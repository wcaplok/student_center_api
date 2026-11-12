import { randomUUID } from 'node:crypto';
import { rows, save } from '../../shared/state.mjs';
import { classAccess, linkedStudents } from '../access/policy.mjs';
import { notifyFamily } from '../notifications/service.mjs';
import { centerDate, effectiveTime, enrollmentHoldsSeat } from './policy.mjs';

function validDate(value, fail) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail(400, 'Enter a valid date');
  return value;
}
function requiredText(value, label, limit, fail) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) fail(400, `Enter ${label} (up to ${limit} characters)`);
  return value.trim();
}
function validatePeriod(type, effectiveDate, resumeDate, fail) {
  validDate(effectiveDate, fail);
  if (effectiveDate < centerDate()) fail(400, 'Effective date must be today or later');
  if (type === 'pause' && validDate(resumeDate, fail) <= effectiveDate) fail(400, 'Return date must be after the effective date');
}
function conflicts(state, enrollmentId, type, start, end, ignoredId) {
  const from = effectiveTime(start);
  const until = type === 'withdraw' ? Infinity : effectiveTime(end);
  return rows(state, 'enrollmentRequests').some(row => row.id !== ignoredId && row.enrollmentId === enrollmentId &&
    ['pending', 'approved'].includes(row.status) &&
    !(type === 'withdraw' && row.type === 'pause') &&
    from < (row.type === 'withdraw' ? Infinity : effectiveTime(row.resumeDate)) && effectiveTime(row.effectiveDate) < until);
}

export function handleEnrollmentRequests({ db, user, path, method, input, fail }) {
  const state = db.state;
  const enrollment = id => rows(state, 'enrollments').find(row => row.id === id);
  const group = id => rows(state, 'classes').find(row => row.id === enrollment(id)?.classId);
  const manager = ['admin', 'manager'].includes(user.role);
  const family = studentId => linkedStudents(user).includes(studentId);
  const manages = row => manager && classAccess(user, group(row.enrollmentId), state);
  const visible = row => family(row.studentId) || manages(row);
  const view = row => ({ ...row, studentName: state.students.find(student => student.id === row.studentId)?.fullName ?? row.studentId,
    className: group(row.enrollmentId)?.name ?? row.classId, canDecide: manages(row),
    canWithdraw: row.requestedBy === user.id && user.role === 'parent' });
  if (path === '/api/v1/enrollment-requests' && method === 'GET') {
    return rows(state, 'enrollmentRequests').filter(visible).map(view).reverse();
  }
  if (path === '/api/v1/enrollment-requests' && method === 'POST') {
    if (user.role !== 'parent' || !family(input.studentId)) fail(403, 'Only a confirmed parent can submit this request');
    if (!['pause', 'withdraw'].includes(input.type)) fail(400, 'Select a study break or class withdrawal');
    if (!Array.isArray(input.enrollmentIds) || !input.enrollmentIds.length || input.enrollmentIds.length > 20 ||
        new Set(input.enrollmentIds).size !== input.enrollmentIds.length) fail(400, 'Select 1–20 class enrollments');
    const resumeDate = input.type === 'pause' ? input.resumeDate : null;
    validatePeriod(input.type, input.effectiveDate, resumeDate, fail);
    const reason = requiredText(input.reason, 'a reason', 1000, fail);
    const bundleId = randomUUID();
    const created = input.enrollmentIds.map(id => {
      const row = enrollment(id);
      if (!row || row.studentId !== input.studentId || !group(id)?.active ||
          !enrollmentHoldsSeat(row, Math.max(effectiveTime(input.effectiveDate), Date.now()))) fail(403, 'Enrollment is outside your child’s active classes');
      if (conflicts(state, id, input.type, input.effectiveDate, resumeDate ?? '9999-12-31')) fail(409, 'A conflicting request already exists');
      return { id: randomUUID(), bundleId, enrollmentId: id, studentId: row.studentId, classId: row.classId,
        type: input.type, effectiveDate: input.effectiveDate, resumeDate,
        requestedEffectiveDate: input.effectiveDate, requestedResumeDate: resumeDate,
        reason, status: 'pending', requestedBy: user.id, createdAt: new Date().toISOString() };
    });
    return save(db, () => {
      state.center = { ...state.center, enrollmentRequests: [...rows(state, 'enrollmentRequests'), ...created] };
      for (const row of created) {
        const approvers = state.users.filter(account => account.status === 'active' && ['admin', 'manager'].includes(account.role) &&
          classAccess(account, group(row.enrollmentId), state)).map(account => account.id);
        notifyFamily(state, row.studentId, `A class ${row.type === 'pause' ? 'preservation' : 'withdrawal'} request was submitted.`, approvers, { type: 'enrollment', classId: row.classId, sourceId: row.id, key: row.id + ':submitted' });
      }
      return created.map(view);
    });
  }
  const match = path.match(/^\/api\/v1\/enrollment-requests\/([^/]+)\/(decision|withdraw)$/);
  if (!match || method !== 'POST') fail(405, 'Method not allowed');
  const request = rows(state, 'enrollmentRequests').find(row => row.id === match[1]);
  if (!request || !visible(request)) fail(404, 'Request not found');
  const withdraw = match[2] === 'withdraw';
  if (withdraw ? !view(request).canWithdraw : !manages(request)) fail(403, 'You cannot process this request');
  const status = withdraw ? 'withdrawn' : input.status;
  if (!['approved', 'rejected', 'withdrawn'].includes(status)) fail(400, 'Invalid decision');
  if (request.status === status) return view(request);
  if (request.status !== 'pending') fail(409, 'Request has already been processed');
  const decisionReason = status === 'rejected' ? requiredText(input.reason, 'a rejection reason', 1000, fail) : '';
  let change;
  if (status === 'approved') {
    const effectiveDate = input.effectiveDate ?? request.effectiveDate;
    const resumeDate = request.type === 'pause' ? input.resumeDate ?? request.resumeDate : null;
    validatePeriod(request.type, effectiveDate, resumeDate, fail);
    const row = enrollment(request.enrollmentId);
    if (!row || !group(row.id)?.active || !enrollmentHoldsSeat(row, Math.max(effectiveTime(effectiveDate), Date.now()))) fail(409, 'Enrollment is no longer active');
    if (conflicts(state, row.id, request.type, effectiveDate, resumeDate ?? '9999-12-31', request.id)) fail(409, 'A conflicting request must be processed first');
    const feePlan = requiredText(input.feePlan, 'the fee arrangement', 2000, fail);
    const returnPlan = request.type === 'pause' ? requiredText(input.returnPlan, 'the return plan', 2000, fail) : '';
    change = { effectiveDate, resumeDate, feePlan, returnPlan };
  }
  return save(db, () => {
    Object.assign(request, change, { status, decisionReason, decidedBy: user.id, decidedAt: new Date().toISOString() });
    if (status === 'approved') {
      const row = enrollment(request.enrollmentId);
      row.lifecycle = [...(row.lifecycle ?? []), { requestId: request.id, type: request.type,
        effectiveDate: request.effectiveDate, resumeDate: request.resumeDate }];
      for (const other of rows(state, 'enrollmentRequests')) {
        if (other.id !== request.id && other.enrollmentId === row.id && other.status === 'pending' &&
            request.type === 'withdraw' && other.resumeDate > request.effectiveDate) {
          Object.assign(other, { status: 'superseded', decidedBy: user.id, decidedAt: request.decidedAt, decisionReason: 'Class withdrawal approved' });
        }
      }
      const affected = session => session?.classId === row.classId && session.startsAt >= new Date(effectiveTime(request.effectiveDate)).toISOString() &&
        (request.type === 'withdraw' || Date.parse(session.startsAt) < effectiveTime(request.resumeDate));
      for (const leave of rows(state, 'leaveRequests')) {
        const session = rows(state, 'sessions').find(session => session.id === leave.sessionId);
        if (leave.studentId === row.studentId && affected(session) && ['pending', 'approved'].includes(leave.status) &&
            !rows(state, 'attendance').some(record => record.sessionId === session.id && record.finalizedAt)) {
          Object.assign(leave, { status: 'cancelled', decisionReason: 'Enrollment change approved', decidedBy: user.id, decidedAt: request.decidedAt });
        }
      }
      for (const booking of rows(state, 'makeupBookings')) {
        const source = rows(state, 'sessions').find(session => session.id === booking.sourceSessionId);
        const target = rows(state, 'sessions').find(session => session.id === booking.targetSessionId);
        if (booking.studentId === row.studentId && booking.status === 'booked' && source?.classId === row.classId &&
            target && Date.parse(target.startsAt) >= effectiveTime(request.effectiveDate) &&
            (request.type === 'withdraw' || Date.parse(target.startsAt) < effectiveTime(request.resumeDate))) {
          Object.assign(booking, { status: 'cancelled', cancelReason: 'Enrollment change approved', cancelledAt: request.decidedAt, cancelledBy: user.id });
          notifyFamily(state, row.studentId, 'A makeup booking was cancelled following an enrollment change.', [], { type: 'makeup', classId: row.classId, sourceId: booking.id, key: booking.id + ':enrollment:' + request.id });
        }
      }
    }
    const teacherId = group(request.enrollmentId)?.teacherId;
    notifyFamily(state, request.studentId, `Class ${request.type === 'pause' ? 'preservation' : 'withdrawal'} request ${status}.`,
      status === 'approved' && teacherId ? [teacherId] : [], { type: 'enrollment', classId: request.classId, sourceId: request.id, key: request.id + ':' + status });
    return view(request);
  });
}
