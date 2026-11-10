import { randomUUID } from 'node:crypto';
import { classAccess, linkedStudents } from './policy.mjs';
import { enrollmentActiveOn, enrollmentHoldsSeat } from './enrollment-policy.mjs';

export const rows = (state, key) => state.center?.[key] ?? [];
const sessionById = (state, id) => rows(state, 'sessions').find(row => row.id === id);
const groupFor = (state, session) => rows(state, 'classes').find(row => row.id === session?.classId);
const isStaff = user => ['admin', 'manager', 'teacher', 'assistant'].includes(user.role);
const overlaps = (a, b) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;
const canManage = (user, session, state) => isStaff(user) && classAccess(user, groupFor(state, session), state);
const family = (user, studentId) => linkedStudents(user).includes(studentId);
const seesRecord = (user, record, state) => family(user, record.studentId) || canManage(user, sessionById(state, record.sourceSessionId ?? record.sessionId), state);

export function notifyFamily(state, studentId, message, extraIds = []) {
  const recipientIds = new Set(extraIds);
  for (const account of state.users) {
    if (account.status === 'active' && family(account, studentId)) recipientIds.add(account.id);
  }
  state.center ??= {};
  state.center.notifications = [...rows(state, 'notifications'), ...[...recipientIds].map(recipientId => ({
    id: randomUUID(), recipientId, message, createdAt: new Date().toISOString(), readAt: null,
  }))];
}

export function save(db, change) {
  const state = db.state;
  const before = structuredClone(state.center);
  try { const result = change(); db.save(); return result; }
  catch (error) { if (db.state === state) state.center = before; throw error; }
}

export function attendanceRoster(state, session) {
  const saved = rows(state, 'attendance').find(row => row.sessionId === session.id);
  if (saved?.finalizedAt) return saved.entries;
  const enrollmentIds = rows(state, 'enrollments').filter(row => enrollmentActiveOn(row, session.startsAt) && row.classId === session.classId).map(row => row.studentId);
  const bookingIds = rows(state, 'makeupBookings').filter(row => row.targetSessionId === session.id && row.status === 'booked').map(row => row.studentId);
  const ids = new Set([...enrollmentIds, ...bookingIds]);
  return [...ids].map(studentId => {
    const existing = saved?.entries.find(row => row.studentId === studentId);
    const booking = rows(state, 'makeupBookings').find(row => row.targetSessionId === session.id && row.studentId === studentId && row.status === 'booked');
    const approvedLeave = rows(state, 'leaveRequests').find(row => row.studentId === studentId && row.sessionId === session.id && row.status === 'approved');
    return { studentId, name: state.students.find(row => row.id === studentId)?.fullName ?? studentId,
      status: existing?.status ?? 'unmarked', lateMinutes: existing?.lateMinutes ?? null, note: existing?.note ?? '',
      makeupBookingId: booking?.id ?? null, leaveReason: approvedLeave?.reason ?? null };
  });
}

export function reconcileBookings(state, sessionId) {
  const attendance = rows(state, 'attendance').find(row => row.sessionId === sessionId);
  for (const booking of rows(state, 'makeupBookings')) {
    if (booking.status === 'cancelled') continue;
    const before = booking.status;
    if (booking.targetSessionId === sessionId && attendance?.finalizedAt) {
      const entry = attendance.entries.find(row => row.studentId === booking.studentId);
      booking.status = entry && ['present', 'late'].includes(entry.status) ? 'completed' : 'absent';
    }
    if (booking.sourceSessionId === sessionId && attendance?.finalizedAt &&
        attendance.entries.find(row => row.studentId === booking.studentId)?.status !== 'excused') {
      booking.status = 'cancelled';
      booking.cancelReason = 'Original attendance no longer qualifies for makeup';
    }
    if (before !== booking.status) notifyFamily(state, booking.studentId, `Makeup attendance updated: ${booking.status}.`);
  }
}

export function handleWorkflow({ db, user, path, method, input, query, fail }) {
  const state = db.state;
  const findSession = id => sessionById(state, id);
  const studentName = id => state.students.find(row => row.id === id)?.fullName ?? id;
  const describeSession = id => {
    const session = findSession(id);
    return session ? `${groupFor(state, session)?.name ?? ''} · ${session.topic} · ${session.startsAt}` : id;
  };
  const enrich = row => ({ ...row, studentName: studentName(row.studentId),
    sessionLabel: describeSession(row.sourceSessionId ?? row.sessionId),
    targetLabel: row.targetSessionId ? describeSession(row.targetSessionId) : undefined });
  const validReason = value => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 1000) fail(400, 'Enter a reason (1–1000 characters)');
    return value.trim();
  };
  if (path === '/api/v1/notifications' && method === 'GET') return rows(state, 'notifications').filter(row => row.recipientId === user.id).slice().reverse();
  const readMatch = path.match(/^\/api\/v1\/notifications\/([^/]+)\/read$/);
  if (readMatch && method === 'POST') {
    const notification = rows(state, 'notifications').find(row => row.id === readMatch[1] && row.recipientId === user.id);
    if (!notification) fail(404, 'Notification not found');
    return save(db, () => { notification.readAt ??= new Date().toISOString(); return notification; });
  }
  if (path === '/api/v1/leave-requests' && method === 'GET') return rows(state, 'leaveRequests').filter(row => seesRecord(user, row, state)).map(enrich).reverse();
  if (path === '/api/v1/leave-requests' && method === 'POST') {
    if (user.role !== 'parent' || !family(user, input.studentId)) fail(403, 'Only a linked parent can request leave');
    const session = findSession(input.sessionId);
    if (!session?.active || !groupFor(state, session)?.active || Date.parse(session.startsAt) <= Date.now()) fail(400, 'Choose an upcoming active session');
    if (!rows(state, 'enrollments').some(row => enrollmentActiveOn(row, session.startsAt) && row.classId === session.classId && row.studentId === input.studentId)) fail(403, 'Student is not participating in this session');
    if (rows(state, 'attendance').some(row => row.sessionId === session.id && row.finalizedAt)) fail(409, 'Attendance is already finalized');
    if (rows(state, 'leaveRequests').some(row => row.studentId === input.studentId && row.sessionId === session.id && ['pending', 'approved'].includes(row.status))) fail(409, 'A leave request already exists');
    const row = { id: randomUUID(), studentId: input.studentId, sessionId: session.id, reason: validReason(input.reason),
      status: 'pending', requestedBy: user.id, createdAt: new Date().toISOString() };
    return save(db, () => {
      state.center = { ...state.center, leaveRequests: [...rows(state, 'leaveRequests'), row] };
      notifyFamily(state, row.studentId, 'A leave request has been submitted.', state.users.filter(account =>
        account.status === 'active' && ['admin', 'manager', 'teacher'].includes(account.role) && canManage(account, session, state)).map(account => account.id));
      return enrich(row);
    });
  }
  const leaveMatch = path.match(/^\/api\/v1\/leave-requests\/([^/]+)\/(decision|withdraw)$/);
  if (leaveMatch && method === 'POST') {
    const row = rows(state, 'leaveRequests').find(row => row.id === leaveMatch[1]);
    if (!row || !seesRecord(user, row, state)) fail(404, 'Request not found');
    if (leaveMatch[2] === 'withdraw') {
      if (row.requestedBy !== user.id || user.role !== 'parent') fail(403, 'Only the requesting parent can withdraw');
    } else if (!['admin', 'manager', 'teacher'].includes(user.role) || !canManage(user, findSession(row.sessionId), state)) fail(403, 'Only assigned approvers can decide');
    const status = leaveMatch[2] === 'withdraw' ? 'withdrawn' : input.status;
    if (!['withdrawn', 'approved', 'rejected'].includes(status)) fail(400, 'Invalid decision');
    if (row.status === status) return enrich(row);
    if (row.status !== 'pending') fail(409, 'Request is no longer pending');
    if (status === 'approved' && (!findSession(row.sessionId)?.active || !groupFor(state, findSession(row.sessionId))?.active)) fail(409, 'Session is no longer active');
    if (status === 'approved' && !rows(state, 'enrollments').some(enrollment => enrollment.studentId === row.studentId &&
      enrollment.classId === findSession(row.sessionId)?.classId && enrollmentActiveOn(enrollment, findSession(row.sessionId).startsAt))) fail(409, 'Student is not participating in this session');
    if (rows(state, 'attendance').some(item => item.sessionId === row.sessionId && item.finalizedAt)) fail(409, 'Attendance has already been finalized');
    const reason = status === 'rejected' ? validReason(input.reason) : '';
    return save(db, () => {
      Object.assign(row, { status, decisionReason: reason, decidedBy: user.id, decidedAt: new Date().toISOString() });
      notifyFamily(state, row.studentId, `Leave request ${status}.`);
      return enrich(row);
    });
  }
  if (path === '/api/v1/makeup-absences' && method === 'GET') {
    return rows(state, 'attendance').filter(row => row.finalizedAt && findSession(row.sessionId)?.active).flatMap(record => record.entries
      .filter(entry => entry.status === 'excused' && family(user, entry.studentId) && !entry.makeupBookingId &&
        rows(state, 'enrollments').some(enrollment => enrollment.studentId === entry.studentId &&
          enrollment.classId === findSession(record.sessionId)?.classId && enrollmentHoldsSeat(enrollment)))
      .map(entry => enrich({ studentId: entry.studentId, sourceSessionId: record.sessionId })));
  }
  const options = (studentId, sourceSessionId) => {
    if (!family(user, studentId)) fail(403, 'Student is outside your family');
    const source = findSession(sourceSessionId);
    const sourceGroup = groupFor(state, source);
    const attendance = rows(state, 'attendance').find(row => row.sessionId === sourceSessionId && row.finalizedAt);
    const originalEntry = attendance?.entries.find(row => row.studentId === studentId);
    if (!source?.active || !sourceGroup?.active || originalEntry?.status !== 'excused' || originalEntry.makeupBookingId) fail(400, 'Select a finalized excused absence');
    if (rows(state, 'makeupBookings').some(row => row.studentId === studentId && row.sourceSessionId === sourceSessionId && row.status !== 'cancelled')) return [];
    const studentEnrollments = rows(state, 'enrollments').filter(row => row.studentId === studentId);
    const reserved = rows(state, 'makeupBookings').filter(row => row.studentId === studentId && row.status === 'booked').map(row => row.targetSessionId);
    return rows(state, 'sessions').filter(target => {
      const group = groupFor(state, target);
      const room = rows(state, 'rooms').find(row => row.id === target.roomId);
      if (!target.active || !group?.active || !room?.active || group.id === sourceGroup.id ||
          group.branchId !== sourceGroup.branchId || group.courseId !== sourceGroup.courseId ||
          target.topic.trim().toLowerCase() !== source.topic.trim().toLowerCase() ||
          Date.parse(target.startsAt) <= Date.now() ||
          !studentEnrollments.some(enrollment => enrollment.classId === sourceGroup.id && enrollmentActiveOn(enrollment, target.startsAt)) ||
          studentEnrollments.some(enrollment => enrollment.classId === group.id && enrollmentActiveOn(enrollment, target.startsAt))) return false;
      if (rows(state, 'attendance').some(row => row.sessionId === target.id && row.finalizedAt)) return false;
      const count = rows(state, 'enrollments').filter(row => enrollmentHoldsSeat(row, target.startsAt) && row.classId === group.id).length +
        rows(state, 'makeupBookings').filter(row => row.targetSessionId === target.id && row.status === 'booked').length;
      if (count >= Math.min(room.capacity, group.capacity)) return false;
      return !rows(state, 'sessions').some(row => row.active && row.id !== target.id &&
        (studentEnrollments.some(enrollment => enrollment.classId === row.classId && enrollmentActiveOn(enrollment, row.startsAt)) ||
          reserved.includes(row.id)) && overlaps(row, target));
    }).map(row => ({ id: row.id, label: describeSession(row.id) }));
  };
  if (path === '/api/v1/makeup-options' && method === 'GET') return options(query.get('studentId'), query.get('sourceSessionId'));
  if (path === '/api/v1/makeup-bookings' && method === 'GET') return rows(state, 'makeupBookings')
    .filter(row => seesRecord(user, row, state) || canManage(user, findSession(row.targetSessionId), state)).map(enrich).reverse();
  if (path === '/api/v1/makeup-bookings' && method === 'POST') {
    if (!options(input.studentId, input.sourceSessionId).some(row => row.id === input.targetSessionId)) fail(409, 'This session is no longer available');
    const row = { id: randomUUID(), studentId: input.studentId, sourceSessionId: input.sourceSessionId,
      targetSessionId: input.targetSessionId, status: 'booked', createdBy: user.id, createdAt: new Date().toISOString() };
    return save(db, () => {
      state.center = { ...state.center, makeupBookings: [...rows(state, 'makeupBookings'), row] };
      const teacherId = groupFor(state, findSession(row.targetSessionId))?.teacherId;
      notifyFamily(state, row.studentId, 'Makeup session booked.', teacherId ? [teacherId] : []);
      return enrich(row);
    });
  }
  const cancelMatch = path.match(/^\/api\/v1\/makeup-bookings\/([^/]+)\/cancel$/);
  if (cancelMatch && method === 'POST') {
    const row = rows(state, 'makeupBookings').find(row => row.id === cancelMatch[1]);
    if (!row || !seesRecord(user, row, state)) fail(404, 'Booking not found');
    const target = findSession(row.targetSessionId);
    if (!family(user, row.studentId) && !['admin', 'manager'].includes(user.role)) fail(403, 'Access denied');
    if (row.status === 'cancelled') return enrich(row);
    if (row.status !== 'booked' || Date.parse(target.startsAt) <= Date.now()) fail(409, 'Booking can no longer be cancelled');
    return save(db, () => {
      row.status = 'cancelled'; row.cancelledAt = new Date().toISOString(); row.cancelledBy = user.id;
      const teacherId = groupFor(state, target)?.teacherId;
      notifyFamily(state, row.studentId, 'Makeup booking cancelled.', teacherId ? [teacherId] : []);
      return enrich(row);
    });
  }
  fail(405, 'Method not allowed');
}
