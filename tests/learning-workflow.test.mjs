import { handleNotifications } from '../src/modules/notifications/notifications.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleWorkflow, attendanceRoster } from '../src/modules/learning/workflow.mjs';
import { handleAttendance } from '../src/modules/attendance/attendance.mjs';
import { handleCenter } from '../src/modules/center/center.mjs';

function fixture() {
  const future = days => new Date(Date.now() + days * 86400000).toISOString();
  const session = (id, classId, day, topic = 'Quadratics') => ({
    id, classId, roomId: 'room', topic, startsAt: future(day), endsAt: future(day + 0.04), active: true,
  });
  const admin = { id: 'admin', role: 'admin', status: 'active' };
  const teacher = { id: 'teacher', role: 'teacher', status: 'active' };
  const parent = { id: 'parent', role: 'parent', studentIds: ['s1', 's2'], status: 'active' };
  const student = { id: 'student', role: 'student', studentId: 's1', status: 'active' };
  const stranger = { id: 'stranger', role: 'parent', studentIds: ['s3'], status: 'active' };
  const assistant = { id: 'assistant', role: 'assistant', classIds: ['a'], status: 'active' };
  const state = {
    users: [admin, teacher, parent, student, stranger, assistant],
    students: ['s1', 's2', 's3'].map(id => ({ id, fullName: id, status: 'active' })),
    center: {
      branches: [{ id: 'branch', active: true }], rooms: [{ id: 'room', branchId: 'branch', capacity: 4, active: true }],
      courses: [{ id: 'course', active: true }],
      classes: [
        { id: 'a', name: 'A', courseId: 'course', branchId: 'branch', teacherId: teacher.id, capacity: 4, active: true },
        { id: 'b', name: 'B', courseId: 'course', branchId: 'branch', teacherId: teacher.id, capacity: 1, active: true },
        { id: 'c', name: 'C', courseId: 'course', branchId: 'other', teacherId: teacher.id, capacity: 4, active: true },
      ],
      sessions: [session('source', 'a', 1), session('same-class', 'a', 2), session('target', 'b', 3),
        session('different-topic', 'b', 4, 'Geometry'), session('other-branch', 'c', 5), session('replacement', 'b', 6)],
      enrollments: [{ id: 'e1', studentId: 's1', classId: 'a', active: true }, { id: 'e2', studentId: 's2', classId: 'a', active: true }],
    },
  };
  const db = { state, save() {} };
  const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };
  const call = (path, method = 'GET', input = {}, user = parent) => {
    const url = new URL('/api/v1/' + path, 'http://localhost');
    return (path.startsWith('notifications') ? handleNotifications : handleWorkflow)({ db, user, path: url.pathname, method, input, query: url.searchParams, fail });
  };
  const attend = (sessionId, user, finalize, input) => handleAttendance({ db, sessionId, user, finalize, input, method: finalize ? 'POST' : 'PUT', fail });
  return { db, state, fail, call, attend, admin, teacher, parent, student, stranger, assistant };
}
const denied = (fn, status) => assert.throws(fn, error => error.status === status);

test('leave approval, makeup reservation and finalized attendance form one authorized workflow', () => {
  const f = fixture();
  const request = f.call('leave-requests', 'POST', { studentId: 's1', sessionId: 'source', reason: 'Medical appointment' });
  assert.equal(request.status, 'pending');
  assert.equal(f.call('leave-requests', 'GET', {}, f.stranger).length, 0);
  denied(() => f.call('leave-requests', 'POST', { studentId: 's3', sessionId: 'source', reason: 'Other' }), 403);
  denied(() => f.call('leave-requests', 'POST', { studentId: 's1', sessionId: 'source', reason: 'Duplicate' }), 409);
  denied(() => f.call('leave-requests/' + request.id + '/decision', 'POST', { status: 'approved' }, f.assistant), 403);
  f.call('leave-requests/' + request.id + '/decision', 'POST', { status: 'approved' }, f.teacher);
  const source = f.state.center.sessions[0];
  const roster = attendanceRoster(f.state, source);
  assert.equal(roster[0].status, 'unmarked');
  assert.equal(roster[0].leaveReason, 'Medical appointment');
  f.attend('source', f.teacher, true, { version: 0, taughtContent: 'Quadratics',
    entries: roster.map(row => ({ ...row, status: 'excused' })) });
  const options = f.call('makeup-options?studentId=s1&sourceSessionId=source');
  assert.deepEqual(options.map(row => row.id), ['target', 'replacement']);
  denied(() => f.call('makeup-bookings', 'POST', { studentId: 's1', sourceSessionId: 'source', targetSessionId: 'same-class' }), 409);
  denied(() => f.call('makeup-options?studentId=s1&sourceSessionId=source', 'GET', {}, f.stranger), 403);
  const booking = f.call('makeup-bookings', 'POST', { studentId: 's1', sourceSessionId: 'source', targetSessionId: 'target' });
  assert.equal(booking.status, 'booked');
  denied(() => f.call('makeup-bookings', 'POST', { studentId: 's1', sourceSessionId: 'source', targetSessionId: 'replacement' }, f.student), 409);
  denied(() => f.call('makeup-bookings', 'POST', { studentId: 's2', sourceSessionId: 'source', targetSessionId: 'target' }), 409);
  const receiver = attendanceRoster(f.state, f.state.center.sessions.find(row => row.id === 'target'));
  assert.equal(receiver.length, 1);
  assert.equal(receiver[0].makeupBookingId, booking.id);
  f.attend('target', f.teacher, true, { version: 0, taughtContent: 'Quadratics', entries: receiver.map(row => ({ ...row, status: 'present' })) });
  assert.equal(f.call('makeup-bookings')[0].status, 'completed');
  assert.equal(f.state.center.attendance.find(row => row.sessionId === 'source').entries[0].status, 'excused');
  assert.equal(f.call('makeup-bookings', 'GET', {}, f.stranger).length, 0);
  assert.ok(f.call('notifications').length > 0);
  const notification = f.call('notifications')[0];
  denied(() => f.call('notifications/' + notification.id + '/read', 'POST', {}, f.stranger), 404);
  assert.ok(f.call('notifications/' + notification.id + '/read', 'POST').readAt);
});

test('withdrawal and rejection preserve attendance and approval does not imply absence', () => {
  const f = fixture();
  const request = f.call('leave-requests', 'POST', { studentId: 's1', sessionId: 'source', reason: 'Family event' });
  f.call('leave-requests/' + request.id + '/withdraw', 'POST');
  denied(() => f.call('leave-requests/' + request.id + '/decision', 'POST', { status: 'approved' }, f.teacher), 409);
  const retry = f.call('leave-requests', 'POST', { studentId: 's1', sessionId: 'source', reason: 'Family event' });
  denied(() => f.call('leave-requests/' + retry.id + '/decision', 'POST', { status: 'rejected' }, f.teacher), 400);
  f.call('leave-requests/' + retry.id + '/decision', 'POST', { status: 'rejected', reason: 'Please contact reception' }, f.teacher);
  assert.equal(f.state.center.attendance, undefined);
  const approved = f.call('leave-requests', 'POST', { studentId: 's1', sessionId: 'source', reason: 'Family event' });
  f.call('leave-requests/' + approved.id + '/decision', 'POST', { status: 'approved' }, f.teacher);
  f.attend('source', f.teacher, true, { version: 0, taughtContent: 'Quadratics',
    entries: attendanceRoster(f.state, f.state.center.sessions[0]).map(row => ({ ...row, status: 'present' })) });
  assert.equal(f.call('makeup-absences').length, 0);
});

test('cancellation releases a seat and corrections update makeup status', () => {
  const f = fixture();
  f.attend('source', f.teacher, true, { version: 0, taughtContent: 'Quadratics',
    entries: attendanceRoster(f.state, f.state.center.sessions[0]).map(row => ({ ...row, status: 'excused' })) });
  const booking = f.call('makeup-bookings', 'POST', { studentId: 's1', sourceSessionId: 'source', targetSessionId: 'target' });
  f.call('makeup-bookings/' + booking.id + '/cancel', 'POST', {}, f.student);
  assert.ok(f.call('makeup-options?studentId=s2&sourceSessionId=source').some(row => row.id === 'target'));
  const replacement = f.call('makeup-bookings', 'POST', { studentId: 's2', sourceSessionId: 'source', targetSessionId: 'target' });
  handleCenter({ db: f.db, resource: 'sessions', id: 'target', method: 'DELETE', user: f.admin, input: {}, fail: f.fail });
  assert.equal(f.call('makeup-bookings').find(row => row.id === replacement.id).status, 'cancelled');
  const third = f.call('makeup-bookings', 'POST', { studentId: 's2', sourceSessionId: 'source', targetSessionId: 'replacement' });
  const receiver = f.state.center.sessions.find(row => row.id === 'replacement');
  f.attend('replacement', f.teacher, true, { version: 0, taughtContent: 'Quadratics',
    entries: attendanceRoster(f.state, receiver).map(row => ({ ...row, status: 'late', lateMinutes: 5 })) });
  assert.equal(f.call('makeup-bookings').find(row => row.id === third.id).status, 'completed');
  const saved = f.state.center.attendance.find(row => row.sessionId === 'replacement');
  f.attend('replacement', f.admin, false, { version: saved.version, taughtContent: saved.taughtContent, reason: 'Wrong arrival record',
    entries: saved.entries.map(row => ({ ...row, status: 'absent' })) });
  assert.equal(f.call('makeup-bookings').find(row => row.id === third.id).status, 'absent');
  const original = f.state.center.attendance.find(row => row.sessionId === 'source');
  f.attend('source', f.admin, false, { version: original.version, taughtContent: original.taughtContent, reason: 'Verified attendance',
    entries: original.entries.map(row => ({ ...row, status: 'present' })) });
  assert.equal(f.call('makeup-bookings').find(row => row.id === third.id).status, 'cancelled');
});

test('schedule conflicts and new enrollments respect reserved makeup seats', () => {
  const f = fixture();
  f.attend('source', f.teacher, true, { version: 0, taughtContent: 'Quadratics',
    entries: attendanceRoster(f.state, f.state.center.sessions[0]).map(row => ({ ...row, status: 'excused' })) });
  f.call('makeup-bookings', 'POST', { studentId: 's1', sourceSessionId: 'source', targetSessionId: 'target' });
  denied(() => handleCenter({ db: f.db, resource: 'enrollments', method: 'POST', user: f.admin,
    input: { studentId: 's3', classId: 'b' }, fail: f.fail }), 409);
  const other = f.state.center.sessions.find(row => row.id === 'same-class');
  const target = f.state.center.sessions.find(row => row.id === 'target');
  f.state.center.sessions = f.state.center.sessions.filter(row => row.id !== 'target');
  // A teacher conflict must not be required for student booking conflicts to be detected.
  f.state.center.classes.find(row => row.id === 'b').teacherId = 'other-teacher';
  target.roomId = 'other-room';
  f.state.center.sessions.push(target);
  assert.throws(() => handleCenter({ db: f.db, resource: 'sessions', id: other.id, method: 'PUT', user: f.admin,
    input: { ...other, startsAt: target.startsAt, endsAt: target.endsAt }, fail: f.fail }),
  error => error.status === 409 && /makeup booking/.test(error.message));
});
