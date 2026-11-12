import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleEnrollmentRequests } from '../src/modules/enrollments/requests.mjs';
import { centerDate, effectiveTime, enrollmentActiveOn, enrollmentHoldsSeat, enrollmentStatus } from '../src/modules/enrollments/policy.mjs';
import { attendanceRoster, handleWorkflow } from '../src/modules/learning/workflow.mjs';
import { handleCenter } from '../src/modules/center/center.mjs';
import { handleHomework } from '../src/modules/study/homework.mjs';
import { handleQuizzes } from '../src/modules/study/quizzes.mjs';

const day = offset => centerDate(Date.now() + offset * 86400000);
const at = offset => new Date(effectiveTime(day(offset)) + 36000000).toISOString();
const denied = (fn, status) => assert.throws(fn, error => error.status === status);

function fixture() {
  const admin = { id: 'admin', role: 'admin', status: 'active' };
  const manager = { id: 'manager', role: 'manager', branchIds: ['a'], status: 'active' };
  const otherManager = { id: 'other-manager', role: 'manager', branchIds: ['b'], status: 'active' };
  const teacher = { id: 'teacher', role: 'teacher', status: 'active' };
  const parent = { id: 'parent', role: 'parent', studentIds: ['s1'], status: 'active' };
  const otherParent = { id: 'other-parent', role: 'parent', studentIds: ['s2'], status: 'active' };
  const student = { id: 'student', role: 'student', studentId: 's1', status: 'active' };
  const state = { users: [admin, manager, otherManager, teacher, parent, otherParent, student],
    students: [{ id: 's1', fullName: 'One', status: 'active' }, { id: 's2', fullName: 'Two', status: 'active' }],
    center: {
      branches: [{ id: 'a', active: true }, { id: 'b', active: true }],
      rooms: [{ id: 'room', branchId: 'a', capacity: 2, active: true }],
      classes: [
        { id: 'class-a', name: 'Math A', branchId: 'a', teacherId: 'teacher', courseId: 'course', capacity: 2, active: true },
        { id: 'class-b', name: 'English B', branchId: 'b', teacherId: 'teacher', courseId: 'other-course', capacity: 2, active: true },
        { id: 'makeup', name: 'Math makeup', branchId: 'a', teacherId: 'teacher', courseId: 'course', capacity: 2, active: true },
      ],
      enrollments: [
        { id: 'e1', classId: 'class-a', studentId: 's1', active: true },
        { id: 'e2', classId: 'class-b', studentId: 's1', active: true },
        { id: 'e3', classId: 'class-a', studentId: 's2', active: true },
      ],
      sessions: [
        { id: 'source', classId: 'class-a', topic: 'Algebra', startsAt: at(-1), endsAt: at(-1), roomId: 'room', active: true },
        { id: 'future', classId: 'class-a', topic: 'Algebra', startsAt: at(1), endsAt: at(1), roomId: 'room', active: true },
        { id: 'target', classId: 'makeup', topic: 'Algebra', startsAt: at(1), endsAt: at(1), roomId: 'room', active: true },
        { id: 'after-return', classId: 'makeup', topic: 'Algebra', startsAt: at(4), endsAt: at(4), roomId: 'room', active: true },
      ],
      charges: [{ id: 'charge', studentId: 's1', classId: 'class-a', amount: 1000000 }],
      payments: [{ id: 'payment', chargeId: 'charge', amount: 500000 }],
    } };
  const db = { state, save() {} };
  const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };
  const call = (suffix = '', method = 'GET', input = {}, user = parent) => handleEnrollmentRequests({
    db, user, path: '/api/v1/enrollment-requests' + suffix, method, input, fail,
  });
  const request = (type = 'pause', ids = ['e1'], effectiveDate = day(1), resumeDate = day(3)) =>
    call('', 'POST', { type, studentId: 's1', enrollmentIds: ids, effectiveDate, resumeDate, reason: 'Family arrangements' });
  const approve = (row, user = manager, values = {}) => call('/' + row.id + '/decision', 'POST', {
    status: 'approved', feePlan: 'Carry tuition forward; billing will record adjustments separately.',
    returnPlan: 'Return to the same class on the agreed date.', ...values,
  }, user);
  return { db, state, fail, admin, manager, otherManager, teacher, parent, otherParent, student, call, request, approve };
}

test('parents request multiple class changes and each manager approves only their own branch', () => {
  const f = fixture();
  const requests = f.request('pause', ['e1', 'e2']);
  assert.equal(requests.length, 2);
  assert.equal(f.state.center.enrollments[0].lifecycle, undefined);
  assert.equal(f.call('', 'GET', {}, f.manager).length, 1);
  assert.equal(f.call('', 'GET', {}, f.otherManager).length, 1);
  assert.equal(f.call('', 'GET', {}, f.otherParent).length, 0);
  assert.equal(f.call('', 'GET', {}, f.teacher).length, 0);
  denied(() => f.approve(requests[0], f.otherManager), 404);
  denied(() => f.approve(requests[0], f.parent), 403);
  denied(() => f.approve(requests[0], f.manager, { feePlan: '' }), 400);
  const approved = f.approve(requests[0]);
  assert.equal(approved.status, 'approved');
  assert.equal(f.approve(requests[0]).id, approved.id);
  const row = f.state.center.enrollments[0];
  assert.equal(row.lifecycle.length, 1);
  assert.equal(enrollmentStatus(row, effectiveTime(day(1)) - 1), 'active');
  assert.equal(enrollmentStatus(row, effectiveTime(day(1))), 'paused');
  assert.equal(enrollmentHoldsSeat(row, at(2)), true);
  assert.equal(enrollmentActiveOn(row, effectiveTime(day(3))), true);
  assert.equal(f.state.center.enrollments[1].lifecycle, undefined);
  denied(() => f.call('/' + requests[1].id + '/decision', 'POST', { status: 'rejected' }, f.otherManager), 400);
  f.call('/' + requests[1].id + '/decision', 'POST', { status: 'rejected', reason: 'Please discuss the dates' }, f.otherManager);
  assert.equal(f.state.center.charges[0].amount, 1000000);
  assert.equal(f.state.center.payments[0].amount, 500000);
});

test('withdrawal during a study break ends only the selected class and retains enrollment history', () => {
  const f = fixture();
  f.approve(f.request('pause', ['e1'], day(0), day(3))[0]);
  assert.equal(enrollmentStatus(f.state.center.enrollments[0]), 'paused');
  const withdrawal = f.request('withdraw', ['e1'], day(0))[0];
  f.approve(withdrawal, f.manager, { returnPlan: '' });
  const ended = f.state.center.enrollments[0];
  assert.equal(enrollmentStatus(ended), 'withdrawn');
  assert.equal(enrollmentActiveOn(ended, at(5)), false);
  assert.equal(enrollmentHoldsSeat(ended), false);
  assert.equal(ended.lifecycle.length, 2);
  assert.equal(enrollmentStatus(f.state.center.enrollments[1]), 'active');
  assert.equal(f.state.students[0].status, 'active');
  const rejoined = handleCenter({ db: f.db, resource: 'enrollments', method: 'POST', user: f.admin,
    input: { classId: 'class-a', studentId: 's1' }, fail: f.fail });
  assert.notEqual(rejoined.id, ended.id);
  assert.equal(enrollmentStatus(rejoined), 'active');
  assert.ok(f.state.center.enrollments.some(row => row.id === ended.id));
});

test('approval cancels affected leave and makeup bookings without changing finalized attendance', () => {
  const f = fixture();
  const historical = { sessionId: 'source', finalizedAt: at(-1), entries: [{ studentId: 's1', name: 'One', status: 'excused' }] };
  f.state.center.attendance = [structuredClone(historical)];
  f.state.center.leaveRequests = [{ id: 'leave', studentId: 's1', sessionId: 'future', status: 'approved', reason: 'Travel' }];
  f.state.center.makeupBookings = [{ id: 'booking', studentId: 's1', sourceSessionId: 'source', targetSessionId: 'target', status: 'booked' }];
  f.approve(f.request('pause', ['e1'], day(0), day(3))[0]);
  assert.deepEqual(f.state.center.attendance[0], historical);
  assert.equal(f.state.center.leaveRequests[0].status, 'cancelled');
  assert.equal(f.state.center.makeupBookings[0].status, 'cancelled');
  assert.deepEqual(attendanceRoster(f.state, f.state.center.sessions.find(row => row.id === 'future')).map(row => row.studentId), ['s2']);
  assert.deepEqual(attendanceRoster(f.state, f.state.center.sessions.find(row => row.id === 'target')), []);
  const query = new URLSearchParams({ studentId: 's1', sourceSessionId: 'source' });
  const options = handleWorkflow({ db: f.db, user: f.parent, path: '/api/v1/makeup-options', method: 'GET', input: {}, query, fail: f.fail });
  assert.deepEqual(options.map(row => row.id), ['after-return']);
});

test('a paused student cannot submit homework or extend an active quiz, while work and results remain stored', () => {
  const f = fixture();
  const homework = (path, method, input, user) => handleHomework({ db: f.db, path: '/api/v1/' + path, method, input, user, fail: f.fail });
  const quiz = (path, method, input, user) => handleQuizzes({ db: f.db, path: '/api/v1/' + path, method, input, user, fail: f.fail });
  const assignment = homework('assignments', 'POST', { classId: 'class-a', title: 'Homework', instructions: 'Show your work',
    dueAt: at(5), maxScore: 10, allowLate: true, allowResubmit: true }, f.teacher);
  homework('assignments/' + assignment.id + '/publish', 'POST', {}, f.teacher);
  const draft = homework('assignments/' + assignment.id + '/submission', 'PUT', { revision: 0, content: 'Saved work', files: [] }, f.student);
  const assessment = quiz('quizzes', 'POST', { classId: 'class-a', title: 'Quiz', opensAt: new Date(Date.now() - 1000).toISOString(),
    closesAt: new Date(Date.now() + 3600000).toISOString(), durationMinutes: 10, maxAttempts: 1, resultRelease: 'immediate',
    questions: [{ prompt: '2+2?', options: ['4', '5'], multiple: false, correctIndexes: [0], points: 1 }] }, f.teacher);
  quiz('quizzes/' + assessment.id + '/publish', 'POST', {}, f.teacher);
  const attempt = quiz('quizzes/' + assessment.id + '/attempts', 'POST', {}, f.student);
  f.approve(f.request('pause', ['e1'], day(0), day(3))[0]);
  denied(() => homework('assignments/' + assignment.id + '/submission/submit', 'POST',
    { revision: draft.revision, requestId: 'blocked' }, f.student), 404);
  assert.equal(f.state.center.submissions[0].draft.content, 'Saved work');
  const ended = quiz('attempts/' + attempt.id, 'GET', {}, f.student);
  assert.ok(ended.submittedAt);
  assert.equal(ended.endedReason, 'Enrollment is paused or withdrawn');
  denied(() => quiz('quizzes/' + assessment.id + '/attempts', 'POST', {}, f.student), 403);
  assert.equal(quiz('quizzes', 'GET', {}, f.student).length, 1);
});

test('requests reject overlapping periods and forged enrollments; future withdrawal supersedes pending breaks', () => {
  const f = fixture();
  denied(() => f.request('pause', ['e1', 'forged']), 403);
  assert.equal(f.state.center.enrollmentRequests, undefined);
  denied(() => f.request('pause', ['e1'], day(-1), day(3)), 400);
  const pending = f.request()[0];
  denied(() => f.request(), 409);
  denied(() => handleCenter({ db: f.db, resource: 'enrollments', id: 'e1', method: 'DELETE', input: {}, user: f.admin, fail: f.fail }), 409);
  const withdrawal = f.request('withdraw', ['e1'])[0];
  f.approve(withdrawal, f.manager, { effectiveDate: day(2) });
  assert.equal(f.state.center.enrollmentRequests.find(row => row.id === pending.id).status, 'superseded');
  assert.equal(f.state.center.enrollmentRequests.find(row => row.id === withdrawal.id).requestedEffectiveDate, day(1));
  assert.equal(enrollmentHoldsSeat(f.state.center.enrollments[0], effectiveTime(day(2)) - 1), true);
  assert.equal(enrollmentHoldsSeat(f.state.center.enrollments[0], effectiveTime(day(2))), false);
});
