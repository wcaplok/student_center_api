import { initialState } from '../src/infrastructure/database/initial-state.mjs';
import { hashPassword } from '../src/modules/auth/password.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/app.mjs';
import { openPostgresDatabase } from '../src/infrastructure/database/postgres.mjs';
import pg from 'pg';
import { centerDate } from '../src/modules/enrollments/policy.mjs';

const postgresFixtures = new Map();
async function readState(dataFile) {
  if (postgresFixtures.has(dataFile)) {
    const db = postgresFixtures.get(dataFile);
    return db.run(() => structuredClone(db.state));
  }
  const db = new DatabaseSync(dataFile, { readOnly: true });
  try { return JSON.parse(db.prepare('SELECT payload FROM app_state WHERE id = 1').get().payload); }
  finally { db.close(); }
}

async function fixture(t, legacyState) {
  const testRoot = fileURLToPath(new URL('../.test-data/', import.meta.url));
  mkdirSync(testRoot, { recursive: true });
  const directory = mkdtempSync(join(testRoot, 'student-admin-test-'));
  const dataFile = join(directory, 'database.sqlite');
  const legacyFile = join(directory, 'database.json');
  if (legacyState) writeFileSync(legacyFile, JSON.stringify(legacyState));
  let server;
  const schema = 'api_test_' + directory.split(/[\\/]/).pop().replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const start = async () => {
    let database;
    if (process.env.TEST_DATABASE_URL) {
      database = await openPostgresDatabase({
        connectionString: process.env.TEST_DATABASE_URL, schema,
        initialStateFactory: () => initialState(legacyFile, {}),
      });
      postgresFixtures.set(dataFile, database);
    }
    server = createApplication({ dataFile, legacyFile, database });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
  };
  const stop = async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await server.databaseClosed;
  };
  await start();
  t.after(async () => {
    await stop();
    if (process.env.TEST_DATABASE_URL) {
      const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
      try { await pool.query(`DROP SCHEMA "${schema}" CASCADE`); }
      finally { await pool.end(); postgresFixtures.delete(dataFile); }
    }
    if (existsSync(dataFile)) unlinkSync(dataFile);
    if (legacyState) unlinkSync(legacyFile);
    rmdirSync(directory);
  });
  const call = async (path, { token, method = 'GET', data, headers = {} } = {}) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
    const payload = response.status === 204 ? null : await response.json();
    return { status: response.status, data: payload?.data, message: payload?.message, headers: response.headers };
  };
  const login = async (username, password = '123456') => {
    const result = await call('/api/auth/login', { method: 'POST', data: { username, password } });
    assert.equal(result.status, 200, result.message); return result.data;
  };
  return { call, login, dataFile, restart: async () => { await stop(); await start(); } };
}

const newStudent = {
  studentCode: 'SV-NEW', fullName: 'New Student', email: 'new@student.edu', phone: '0901234567',
  dateOfBirth: '2005-03-17', gender: 'other', major: 'Computer Science', className: 'CS-2026',
  enrollmentYear: 2026, status: 'active', address: '', notes: '',
};

const avatarImage = `data:image/jpeg;base64,${readFileSync(new URL('./fixtures/avatar.jpg', import.meta.url)).toString('base64')}`;

test('study HTTP endpoints persist private submissions and quiz answers across API restarts', async t => {
  const { call, login, restart } = await fixture(t);
  const admin = await login('admin'), teacher = await login('teacher'), student = await login('student');
  const create = async (resource, data) => {
    const result = await call('/api/v1/' + resource, { token: admin.token, method: 'POST', data });
    assert.equal(result.status, 200, result.message); return result.data.id;
  };
  const branchId = await create('branches', { name: 'Study', address: 'Main Street' });
  const subjectId = await create('subjects', { name: 'Math' });
  const courseId = await create('courses', { name: 'Math 9', subjectId, level: '9' });
  const classId = await create('classes', { name: '9A', branchId, courseId, teacherId: teacher.user.id, capacity: 10 });
  await create('enrollments', { classId, studentId: student.user.studentId });
  const assignment = await call('/api/v1/assignments', { token: teacher.token, method: 'POST', data: {
    classId, title: 'Bài tập Toán', instructions: 'Giải phương trình', dueAt: new Date(Date.now() + 86400000).toISOString(),
    maxScore: 10, allowLate: false, allowResubmit: true,
  } });
  assert.equal(assignment.status, 200);
  const assignmentPath = '/api/v1/assignments/' + assignment.data.id;
  assert.equal((await call(assignmentPath + '/publish', { token: teacher.token, method: 'POST' })).status, 200);
  const draft = await call(assignmentPath + '/submission', { token: student.token, method: 'PUT', data: {
    revision: 0, content: 'Bài làm', files: [{ name: 'page.jpg', mime: 'image/jpeg', base64: avatarImage.split(',')[1] }],
  } });
  assert.equal(draft.status, 200, draft.message);
  const fileId = draft.data.draft.files[0].id;
  assert.equal((await call('/api/v1/submission-files/' + fileId, { token: teacher.token })).status, 404);
  assert.equal((await call(assignmentPath + '/submission/submit', { token: student.token, method: 'POST',
    data: { revision: draft.data.revision, requestId: 'http-submission' } })).status, 200);
  const charge = await call('/api/v1/charges', { token: admin.token, method: 'POST', data: {
    classId, studentId: student.user.studentId, description: 'Course tuition', amount: 1000000, dueDate: '2030-01-01',
  } });
  assert.equal(charge.status, 200);
  const payment = { chargeId: charge.data.id, amount: 300000, method: 'cash', requestId: 'http-payment' };
  assert.equal((await call('/api/v1/payments', { token: admin.token, method: 'POST', data: payment })).data.balance, 700000);
  assert.equal((await call('/api/v1/payments', { token: admin.token, method: 'POST', data: payment })).data.payments.length, 1);
  const bank = await call('/api/v1/question-bank', { token: teacher.token, method: 'POST', data: {
    subjectId, level: '9', topic: 'Algebra', difficulty: 'easy',
    prompt: '2 + 2 = ?', options: ['4', '5'], correctIndexes: [0], multiple: false, points: 1,
  } });
  assert.equal(bank.status, 200, bank.message);
  assert.equal((await call('/api/v1/question-bank')).status, 401);
  assert.equal((await call('/api/v1/question-bank/' + bank.data.id, { token: student.token })).status, 403);
  assert.equal((await call('/api/v1/question-bank?classId=' + classId, { token: teacher.token })).data.length, 1);
  const quiz = await call('/api/v1/quizzes', { token: teacher.token, method: 'POST', data: {
    classId, title: 'Quick quiz', opensAt: new Date(Date.now() - 1000).toISOString(), closesAt: new Date(Date.now() + 3600000).toISOString(),
    durationMinutes: 5, maxAttempts: 1, resultRelease: 'immediate',
    questions: [{ bankQuestionId: bank.data.id, bankRevision: bank.data.revision }],
  } });
  assert.equal(quiz.status, 200);
  const quizPath = '/api/v1/quizzes/' + quiz.data.id;
  const key = (await call(quizPath, { token: teacher.token })).data.questions[0];
  assert.equal((await call(quizPath + '/publish', { token: teacher.token, method: 'POST' })).status, 200);
  const attempt = await call(quizPath + '/attempts', { token: student.token, method: 'POST' });
  assert.equal(attempt.status, 200);
  assert.equal(attempt.data.questions[0].correctOptionIds, undefined);
  const attemptPath = '/api/v1/attempts/' + attempt.data.id;
  assert.equal((await call(attemptPath + '/answers', { token: student.token, method: 'PUT',
    data: { revision: 0, questionId: key.id, optionIds: key.correctOptionIds } })).status, 200);
  const archived = await call('/api/v1/question-bank/' + bank.data.id + '/archive', { token: teacher.token, method: 'POST',
    data: { revision: bank.data.revision, reason: 'Snapshot remains usable' } });
  assert.equal(archived.status, 200, archived.message);
  await restart();
  assert.equal((await call('/api/v1/question-bank', { token: teacher.token })).data.length, 0);
  assert.equal((await call('/api/v1/question-bank?includeArchived=true', { token: teacher.token })).data[0].active, false);
  assert.equal((await call('/api/v1/question-bank/' + bank.data.id, { token: student.token })).status, 403);
  assert.equal((await call(quizPath, { token: teacher.token })).data.questions[0].prompt, '2 + 2 = ?');
  assert.equal((await call('/api/v1/charges/' + charge.data.id, { token: student.token })).data.balance, 700000);
  assert.equal((await call('/api/v1/charges', { token: teacher.token })).status, 403);
  assert.equal((await call('/api/v1/submission-files/' + fileId, { token: teacher.token })).data.base64, avatarImage.split(',')[1]);
  assert.equal((await call(assignmentPath + '/submissions', { token: student.token })).data[0].versions[0].content, 'Bài làm');
  assert.equal((await call(attemptPath, { token: student.token })).data.answers.length, 1);
  assert.equal((await call(attemptPath + '/submit', { token: student.token, method: 'POST' })).data.score, 1);
  assert.equal((await call(attemptPath + '/submit', { token: student.token, method: 'POST' })).data.score, 1);
});

test('imports existing JSON once and preserves login and logout across restarts', async t => {
  const legacyState = {
    users: [{ id: 'legacy-admin', username: 'admin', role: 'admin', status: 'active', passwordHash: hashPassword('123456') }],
    students: [{ ...newStudent, id: 'legacy-student' }],
    center: { branches: [{ id: 'legacy-branch', name: 'Main', active: true }] },
  };
  const { call, login, dataFile, restart } = await fixture(t, legacyState);
  const { token, user } = await login('admin');
  assert.equal(user.id, 'legacy-admin');
  assert.equal((await call('/api/v1/branches', { token })).data[0].id, 'legacy-branch');
  assert.equal((await call('/api/students/legacy-student', { token })).data.id, 'legacy-student');
  assert.equal(JSON.stringify(await readState(dataFile)).includes(token), false);
  assert.equal((await call('/api/v1/branches', { token, method: 'POST', data: { name: 'Annex', address: 'Second Street' } })).status, 200);
  await restart();
  assert.equal((await call('/api/auth/me', { token })).status, 200);
  assert.equal((await call('/api/v1/branches', { token })).data.length, 2);
  assert.equal((await call('/api/auth/logout', { token, method: 'POST' })).status, 200);
  await restart();
  assert.equal((await call('/api/auth/me', { token })).status, 401);
});

test('branch managers, assistants and parents have scoped access and revoked assignments persist', async t => {
  const { call, login, dataFile, restart } = await fixture(t);
  const admin = await login('admin');
  const teacher = await login('teacher');
  const post = async (path, data, token = admin.token) => call(path, { token, method: 'POST', data });
  const create = async (resource, data) => {
    const result = await post(`/api/v1/${resource}`, data);
    assert.equal(result.status, 200, result.message);
    return result.data.id;
  };
  const branchA = await create('branches', { name: 'A', address: 'A Street' });
  const branchB = await create('branches', { name: 'B', address: 'B Street' });
  const roomA = await create('rooms', { name: 'A1', branchId: branchA, capacity: 10 });
  const roomB = await create('rooms', { name: 'B1', branchId: branchB, capacity: 10 });
  const subjectId = await create('subjects', { name: 'Math' });
  const courseId = await create('courses', { name: 'Math 9', subjectId, level: '9' });
  const classA = await create('classes', { name: 'A', branchId: branchA, courseId, teacherId: teacher.user.id, capacity: 10 });
  const classB = await create('classes', { name: 'B', branchId: branchB, courseId, teacherId: teacher.user.id, capacity: 10 });
  await create('enrollments', { classId: classA, studentId: 'student-1' });
  await create('enrollments', { classId: classA, studentId: 'student-2' });
  await create('enrollments', { classId: classB, studentId: 'student-3' });
  const sessionA = await create('sessions', { classId: classA, roomId: roomA, topic: 'Algebra', startsAt: '2027-01-01T10:00:00Z', endsAt: '2027-01-01T11:00:00Z' });
  const sessionB = await create('sessions', { classId: classB, roomId: roomB, topic: 'Algebra', startsAt: '2027-01-02T10:00:00Z', endsAt: '2027-01-02T11:00:00Z' });
  const inputs = {
    manager: { username: 'manager1', email: 'manager@example.com', password: 'password123', role: 'manager', status: 'active', branchIds: [branchA] },
    assistant: { username: 'assistant1', email: 'assistant@example.com', password: 'password123', role: 'assistant', status: 'active', classIds: [classA] },
    parent: { username: 'parent1', email: 'parent@example.com', password: 'password123', role: 'parent', status: 'active', studentIds: ['student-1', 'student-3'] },
  };
  const actors = {};
  for (const [role, input] of Object.entries(inputs)) {
    assert.equal((await post('/api/users', input)).status, 200);
    actors[role] = await login(input.username, input.password);
  }
  for (const role of ['manager', 'assistant']) {
    const { token } = actors[role];
    assert.deepEqual((await call('/api/v1/classes', { token })).data.map(row => row.id), [classA]);
    assert.equal((await call(`/api/v1/classes/${classB}`, { token })).status, 404);
    assert.equal((await call(`/api/v1/sessions/${sessionB}/attendance`, { token })).status, 404);
    assert.equal((await call('/api/students', { token })).data.total, 2);
    assert.equal((await call('/api/students/student-3', { token })).status, 403);
    assert.equal((await post('/api/users', inputs.parent, token)).status, 403);
  }
  const managerToken = actors.manager.token;
  assert.equal((await post('/api/v1/rooms', { name: 'Forbidden', branchId: branchB, capacity: 10 }, managerToken)).status, 403);
  assert.equal((await call(`/api/v1/rooms/${roomB}`, { method: 'PUT', token: managerToken, data: { name: 'Moved', branchId: branchA, capacity: 10 } })).status, 404);
  assert.equal((await post('/api/v1/rooms', { name: 'Allowed', branchId: branchA, capacity: 10 }, managerToken)).status, 200);
  assert.equal((await post('/api/v1/subjects', { name: 'Forbidden' }, managerToken)).status, 403);
  assert.equal((await post('/api/v1/rooms', { name: 'Forbidden', branchId: branchA, capacity: 10 }, actors.assistant.token)).status, 403);
  const path = `/api/v1/sessions/${sessionA}/attendance`;
  const roster = (await call(path, { token: actors.assistant.token })).data;
  const marked = { ...roster, taughtContent: 'Algebra', entries: roster.entries.map(row => ({ ...row, status: 'present' })) };
  assert.equal((await post(path + '/finalize', marked, actors.assistant.token)).status, 200);
  const parentToken = actors.parent.token;
  const children = await call('/api/students', { token: parentToken });
  assert.deepEqual(children.data.list.map(row => row.id).sort(), ['student-1', 'student-3']);
  assert.equal((await call('/api/students/student-2', { token: parentToken })).status, 403);
  assert.deepEqual((await call(path, { token: parentToken })).data.entries.map(row => row.studentId), ['student-1']);
  assert.equal((await call(path, { token: parentToken, method: 'PUT', data: marked })).status, 403);
  const parentEnrollments = (await call('/api/v1/enrollments', { token: parentToken })).data;
  const enrollmentA = parentEnrollments.find(row => row.classId === classA && row.studentId === 'student-1');
  const enrollmentB = parentEnrollments.find(row => row.classId === classB && row.studentId === 'student-3');
  const pauseInput = { type: 'pause', studentId: 'student-1', enrollmentIds: [enrollmentA.id],
    effectiveDate: centerDate(), resumeDate: centerDate(Date.now() + 2 * 86400000), reason: 'Family trip' };
  const pause = await post('/api/v1/enrollment-requests', pauseInput, parentToken);
  assert.equal(pause.status, 200, pause.message);
  assert.equal((await call('/api/v1/enrollment-requests', { token: actors.assistant.token })).data.length, 0);
  const approvedPause = await post('/api/v1/enrollment-requests/' + pause.data[0].id + '/decision', {
    status: 'approved', feePlan: 'Carry forward according to center policy', returnPlan: 'Resume the same class',
  }, managerToken);
  assert.equal(approvedPause.status, 200, approvedPause.message);
  assert.equal((await call('/api/v1/enrollments', { token: parentToken })).data.find(row => row.id === enrollmentA.id).status, 'paused');
  const crossBranch = await post('/api/v1/enrollment-requests', { ...pauseInput, type: 'withdraw', studentId: 'student-3', enrollmentIds: [enrollmentB.id] }, parentToken);
  assert.equal(crossBranch.status, 200);
  assert.equal((await post('/api/v1/enrollment-requests/' + crossBranch.data[0].id + '/decision', {
    status: 'approved', feePlan: 'Close the account',
  }, managerToken)).status, 404);
  assert.equal((await post('/api/users', { ...inputs.parent, username: 'invalidparent', email: 'invalid@example.com', studentIds: ['forged-id'] })).status, 400);
  const update = await call(`/api/users/${actors.parent.user.id}`, {
    token: admin.token, method: 'PUT', data: { ...inputs.parent, password: '', studentIds: ['student-3'] },
  });
  assert.equal(update.status, 200);
  assert.equal((await call('/api/auth/me', { token: parentToken })).status, 401);
  await restart();
  assert.equal((await call('/api/auth/me', { token: parentToken })).status, 401);
  const changed = await login(inputs.parent.username, 'password123');
  assert.equal((await call(path, { token: changed.token })).status, 404);
  assert.equal((await call('/api/v1/enrollment-requests', { token: changed.token })).data.some(row => row.studentId === 'student-1'), false);
  const stored = await readState(dataFile);
  assert.deepEqual(stored.accessAudit.at(-1).before.studentIds, ['student-1', 'student-3']);
  assert.deepEqual(stored.accessAudit.at(-1).after.studentIds, ['student-3']);
  const gradingAccess = await call(`/api/users/${actors.assistant.user.id}`, { token: admin.token, method: 'PUT',
    data: { ...inputs.assistant, password: '', canGrade: true } });
  assert.equal(gradingAccess.status, 200);
  assert.equal(gradingAccess.data.canGrade, true);
  assert.equal((await call('/api/auth/me', { token: actors.assistant.token })).status, 401);
});

test('center scheduling enforces capacity, scope and archive dependencies', async t => {
  const { call, login, dataFile } = await fixture(t);
  const admin = await login('admin');
  const teacher = await login('teacher');
  const student = await login('student');
  const post = (resource, data, token = admin.token) => call(`/api/v1/${resource}`, { token, method: 'POST', data });
  const create = async (resource, data) => {
    const result = await post(resource, data);
    assert.equal(result.status, 200, result.message);
    return result.data.id;
  };
  const branchId = await create('branches', { name: 'Main', address: '10 Main Street' });
  const roomId = await create('rooms', { name: 'Room 1', branchId, capacity: 8 });
  const subjectId = await create('subjects', { name: 'Mathematics' });
  const courseId = await create('courses', { name: 'Algebra', subjectId, level: 'Grade 9' });
  const classId = await create('classes', { name: '9A', courseId, branchId, teacherId: teacher.user.id, capacity: 1 });
  const otherClassId = await create('classes', { name: '9B', courseId, branchId, teacherId: teacher.user.id, capacity: 8 });
  await create('enrollments', { classId, studentId: student.user.studentId });
  assert.equal((await post('enrollments', { classId, studentId: 'student-2' })).status, 409);
  assert.equal((await post('subjects', { name: 'Physics' }, teacher.token)).status, 403);
  assert.equal((await call(`/api/v1/classes/${otherClassId}`, { token: student.token })).status, 404);
  assert.equal((await call('/api/v1/classes', { token: teacher.token })).data.length, 2);
  const session = { classId, roomId, topic: 'Quadratics', startsAt: '2027-01-01T10:00:00Z', endsAt: '2027-01-01T11:00:00Z' };
  const sessionId = await create('sessions', session);
  assert.equal((await post('sessions', { ...session, classId: otherClassId })).status, 409);
  assert.equal((await call('/api/v1/sessions', { token: student.token })).data[0].id, sessionId);
  assert.equal((await call(`/api/v1/branches/${branchId}`, { token: admin.token, method: 'DELETE' })).status, 409);
  assert.equal((await readState(dataFile)).center.sessions[0].id, sessionId);

  const attendancePath = `/api/v1/sessions/${sessionId}/attendance`;
  const draft = await call(attendancePath, { token: teacher.token });
  const input = { version: draft.data.version, taughtContent: 'Solved quadratic equations', entries: draft.data.entries };
  assert.equal(input.entries.length, 1);
  assert.equal((await call(`${attendancePath}/finalize`, { method: 'POST', token: teacher.token, data: input })).status, 400);
  const marked = { ...input, entries: input.entries.map(entry => ({ ...entry, status: 'present' })) };
  assert.equal((await call(attendancePath, { method: 'PUT', token: student.token, data: marked })).status, 403);
  assert.equal((await call(attendancePath, { method: 'PUT', token: teacher.token, data: marked })).status, 200);
  assert.deepEqual((await call(attendancePath, { token: student.token })).data.entries, []);
  assert.equal((await call(`${attendancePath}/finalize`, { method: 'POST', token: teacher.token, data: marked })).status, 409);
  const finalize = { ...marked, version: 1 };
  assert.equal((await call(`${attendancePath}/finalize`, { method: 'POST', token: teacher.token, data: finalize })).status, 200);
  const own = await call(attendancePath, { token: student.token });
  assert.equal(own.data.entries[0].status, 'present');
  const correction = { ...finalize, version: 2, entries: marked.entries.map(entry => ({ ...entry, status: 'late', lateMinutes: 10 })) };
  assert.equal((await call(attendancePath, { method: 'PUT', token: teacher.token, data: correction })).status, 409);
  assert.equal((await call(attendancePath, { method: 'PUT', token: admin.token, data: correction })).status, 400);
  assert.equal((await call(attendancePath, { method: 'PUT', token: admin.token, data: { ...correction, reason: 'Checked arrival log' } })).status, 200);
  const audit = (await readState(dataFile)).center.attendance[0].audit;
  assert.equal(audit[0].before.entries[0].status, 'present');
  assert.equal(audit[0].after.entries[0].lateMinutes, 10);

  const future = days => new Date(Date.now() + days * 86400000).toISOString();
  const sourceSessionId = await create('sessions', { classId, roomId, topic: 'Revision', startsAt: future(10), endsAt: future(10.04) });
  const targetSessionId = await create('sessions', { classId: otherClassId, roomId, topic: 'Revision', startsAt: future(11), endsAt: future(11.04) });
  assert.equal((await call('/api/users', { token: admin.token, method: 'POST', data: {
    username: 'parentworkflow', email: 'workflow@example.com', password: 'password123',
    role: 'parent', status: 'active', studentIds: [student.user.studentId],
  } })).status, 200);
  const parent = await login('parentworkflow', 'password123');
  const leave = await call('/api/v1/leave-requests', { token: parent.token, method: 'POST',
    data: { studentId: student.user.studentId, sessionId: sourceSessionId, reason: 'Family appointment' } });
  assert.equal(leave.status, 200);
  assert.equal((await call(`/api/v1/leave-requests/${leave.data.id}/decision`, {
    token: teacher.token, method: 'POST', data: { status: 'approved' },
  })).status, 200);
  const sourcePath = `/api/v1/sessions/${sourceSessionId}/attendance`;
  const sourceRoster = (await call(sourcePath, { token: teacher.token })).data;
  assert.equal(sourceRoster.entries[0].leaveReason, 'Family appointment');
  assert.equal((await call(sourcePath + '/finalize', { token: teacher.token, method: 'POST',
    data: { ...sourceRoster, taughtContent: 'Revision', entries: sourceRoster.entries.map(row => ({ ...row, status: 'excused' })) },
  })).status, 200);
  const payload = { studentId: student.user.studentId, sourceSessionId, targetSessionId };
  const race = await Promise.all([parent.token, student.token].map(token => call('/api/v1/makeup-bookings', { token, method: 'POST', data: payload })));
  assert.deepEqual(race.map(row => row.status).sort(), [200, 409]);
  assert.equal((await call('/api/v1/makeup-bookings', { token: parent.token })).data.length, 1);
  assert.ok((await call('/api/v1/notifications', { token: parent.token })).data.length > 0);
});

test('users can save only their own avatar; image and ownership persist without changing their role', async t => {
  const { call, login, dataFile } = await fixture(t);
  const admin = await login('admin');
  for (const username of ['teacher', 'student']) {
    const actor = await login(username);
    const saved = await call('/api/auth/avatar', { token: actor.token, method: 'PUT', data: { avatar: avatarImage, id: admin.user.id, role: 'admin', roles: ['admin'], studentId: 'student-2' } });
    assert.equal(saved.status, 200, saved.message);
    assert.equal(saved.data.id, actor.user.id); assert.equal(saved.data.roles[0], username);
    assert.equal(saved.data.studentId, actor.user.studentId); assert.equal(saved.data.avatar, avatarImage);
    assert.equal((await call('/api/auth/me', { token: actor.token })).data.avatar, avatarImage);
    assert.equal((await call(`/api/users/${admin.user.id}`, { token: actor.token, method: 'PUT', data: { ...admin.user, avatar: avatarImage } })).status, 403);
    assert.equal((await readState(dataFile)).users.find(u => u.id === actor.user.id).avatar, avatarImage);
  }
  assert.equal((await call('/api/auth/me', { token: admin.token })).data.avatar, '');
  assert.equal((await call('/api/auth/avatar', { method: 'PUT', data: { avatar: avatarImage } })).status, 401);
});

test('administrator can set an account avatar; omitted avatar preserves it and an empty value clears it', async t => {
  const { call, login } = await fixture(t); const admin = await login('admin');
  const teacher = (await call('/api/users', { token: admin.token })).data.find(u => u.role === 'teacher');
  const path = `/api/users/${teacher.id}`;
  const updated = await call(path, { token: admin.token, method: 'PUT', data: { ...teacher, avatar: avatarImage } });
  assert.equal(updated.status, 200); assert.equal(updated.data.avatar, avatarImage);
  assert.equal((await call(path, { token: admin.token, method: 'PUT', data: teacher })).data.avatar, '');
  await call(path, { token: admin.token, method: 'PUT', data: { ...teacher, avatar: avatarImage } });
  const { avatar, ...withoutAvatar } = teacher;
  assert.equal((await call(path, { token: admin.token, method: 'PUT', data: withoutAvatar })).data.avatar, avatarImage);
  const session = await login('teacher');
  assert.equal((await call('/api/auth/avatar', { token: session.token, method: 'PUT', data: { avatar: '' } })).data.avatar, '');
});

test('avatar validation rejects SVG, URLs, corrupted images, nonsquare dimensions, and oversized payloads', async t => {
  const { call, login } = await fixture(t); const { token } = await login('admin');
  const bytes = Buffer.from(avatarImage.split(',')[1], 'base64');
  let frame = -1;
  for (let index = 2; index < bytes.length - 10; index++) if (bytes[index] === 0xff && [0xc0, 0xc2].includes(bytes[index + 1])) { frame = index + 2; break; }
  assert.ok(frame > 0, 'Fixture must include JPEG frame dimensions');
  const oversized = Buffer.from(bytes); oversized.writeUInt16BE(513, frame + 3); oversized.writeUInt16BE(513, frame + 5);
  const nonsquare = Buffer.from(bytes); nonsquare.writeUInt16BE(255, frame + 3);
  const invalid = [
    'https://example.com/avatar.jpg', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/jpeg;base64,aW52YWxpZA==',
    `data:image/jpeg;base64,${oversized.toString('base64')}`, `data:image/jpeg;base64,${nonsquare.toString('base64')}`,
    `data:image/jpeg;base64,${Buffer.alloc(129 * 1024).toString('base64')}`,
  ];
  for (const avatar of invalid) assert.equal((await call('/api/auth/avatar', { token, method: 'PUT', data: { avatar } })).status, 400);
  assert.equal((await call('/api/auth/me', { token })).data.avatar, '');
});

test('anonymous requests cannot read or change student and account records', async t => {
  const { call } = await fixture(t);
  for (const path of ['/api/students', '/api/students/student-1', '/api/students/me', '/api/overview', '/api/users', '/api/roles', '/api/student-options']) assert.equal((await call(path)).status, 401);
  assert.equal((await call('/api/students', { method: 'POST', data: newStudent })).status, 401);
  assert.equal((await call('/api/auth/login', { method: 'POST', data: { username: 'admin', password: 'wrong' } })).status, 401);
});

test('administrator can create, update, and delete a student; data persists with hashed passwords', async t => {
  const { call, login, dataFile } = await fixture(t);
  const { token } = await login('admin');
  const created = await call('/api/students', { token, method: 'POST', data: { ...newStudent, id: 'forged-id', roles: ['admin'] } });
  assert.equal(created.status, 200); assert.notEqual(created.data.id, 'forged-id'); assert.equal(created.data.roles, undefined);
  assert.equal((await call('/api/students', { token, method: 'POST', data: newStudent })).status, 409);
  const updated = await call(`/api/students/${created.data.id}`, { token, method: 'PUT', data: { ...created.data, fullName: 'Updated Student' } });
  assert.equal(updated.status, 200); assert.equal(updated.data.fullName, 'Updated Student');
  let stored = await readState(dataFile);
  assert.equal(stored.students.find(s => s.id === created.data.id).fullName, 'Updated Student');
  assert.ok(stored.users.every(u => !('password' in u) && u.passwordHash && !u.passwordHash.includes('123456')));
  assert.equal((await call(`/api/students/${created.data.id}`, { token, method: 'DELETE' })).status, 200);
  assert.equal((await call(`/api/students/${created.data.id}`, { token })).status, 404);
  stored = await readState(dataFile); assert.ok(!stored.students.some(s => s.id === created.data.id));
});

test('teacher can view and edit but cannot create, delete, or manage accounts', async t => {
  const { call, login } = await fixture(t);
  const { token } = await login('teacher');
  const students = await call('/api/students', { token }); assert.equal(students.status, 200); assert.ok(students.data.total > 1);
  const student = students.data.list[0];
  assert.equal((await call(`/api/students/${student.id}`, { token, method: 'PUT', data: { ...student, notes: 'Updated by teacher' } })).status, 200);
  assert.equal((await call('/api/students', { token, method: 'POST', data: newStudent })).status, 403);
  assert.equal((await call(`/api/students/${student.id}`, { token, method: 'DELETE' })).status, 403);
  for (const path of ['/api/users', '/api/roles', '/api/student-options']) assert.equal((await call(path, { token })).status, 403);
  assert.equal((await call('/api/users', { token, method: 'POST', data: { username: 'hacker', role: 'admin' } })).status, 403);
});

test('student can only read their own profile even with forged IDs and role parameters', async t => {
  const { call, login } = await fixture(t);
  const { token, user } = await login('student');
  const own = await call('/api/students/me', { token }); assert.equal(own.status, 200); assert.equal(own.data.id, user.studentId);
  assert.equal((await call(`/api/students/${user.studentId}`, { token })).status, 200);
  for (const path of ['/api/students', '/api/students?studentId=student-1&role=admin', '/api/students/student-2', '/api/students/unknown', '/api/overview', '/api/users', '/api/roles', '/api/student-options']) assert.equal((await call(path, { token })).status, 403, path);
  assert.equal((await call('/api/students', { token, method: 'POST', data: newStudent })).status, 403);
  assert.equal((await call(`/api/students/${user.studentId}`, { token, method: 'PUT', data: own.data })).status, 403);
  assert.equal((await call(`/api/students/${user.studentId}`, { token, method: 'DELETE' })).status, 403);
  const routes = await call('/api/roles/routes?roles=admin', { token }); assert.deepEqual(routes.data, ['/my-profile', '/center', '/learning-requests', '/study', '/reports', '/finance', '/profile']);
  const profileEscalation = await call('/api/auth/profile', { token, method: 'PUT', data: { roles: ['admin'] } }); assert.equal(profileEscalation.status, 404);
});

test('admin can assign student accounts; role changes and disabling revoke sessions immediately', async t => {
  const { call, login } = await fixture(t);
  const admin = await login('admin');
  const accountData = { username: 'learner2', email: 'learner2@university.edu', password: 'Password123!', role: 'student', studentId: 'student-2', status: 'active' };
  const created = await call('/api/users', { token: admin.token, method: 'POST', data: accountData }); assert.equal(created.status, 200); assert.equal(created.data.passwordHash, undefined);
  assert.equal((await call('/api/users', { token: admin.token, method: 'POST', data: { ...accountData, username: 'duplicate', email: 'duplicate@university.edu' } })).status, 409);
  let student = await login('learner2', 'Password123!');
  assert.equal((await call('/api/students/me', { token: student.token })).data.id, 'student-2');
  assert.equal((await call(`/api/users/${created.data.id}`, { token: admin.token, method: 'PUT', data: { ...accountData, password: '', role: 'teacher', studentId: null } })).status, 200);
  assert.equal((await call('/api/auth/me', { token: student.token })).status, 401);
  const teacher = await login('learner2', 'Password123!'); assert.equal((await call('/api/students', { token: teacher.token })).status, 200);
  await call(`/api/users/${created.data.id}`, { token: admin.token, method: 'PUT', data: { ...accountData, password: '', role: 'teacher', status: 'inactive' } });
  assert.equal((await call('/api/students', { token: teacher.token })).status, 401);
  assert.equal((await call('/api/auth/login', { method: 'POST', data: { username: 'learner2', password: 'Password123!' } })).status, 401);
});

test('self-demotion and linked-profile deletion are rejected', async t => {
  const { call, login } = await fixture(t);
  const { token, user } = await login('admin');
  assert.equal((await call(`/api/users/${user.id}`, { token, method: 'DELETE' })).status, 400);
  assert.equal((await call(`/api/users/${user.id}`, { token, method: 'PUT', data: { ...user, role: 'teacher' } })).status, 400);
  assert.equal((await call(`/api/users/${user.id}`, { token, method: 'PUT', data: { ...user, role: 'admin', status: 'inactive' } })).status, 400);
  assert.equal((await call('/api/students/student-1', { token, method: 'DELETE' })).status, 409);
  assert.equal((await call('/api/users', { token, method: 'POST', data: { username: 'broken', email: 'broken@uni.edu', password: 'Password123!', role: 'student', studentId: 'missing', status: 'active' } })).status, 400);
});

test('filters, paging, and server-side input validation work', async t => {
  const { call, login } = await fixture(t); const { token } = await login('admin');
  const filtered = await call('/api/students?search=SV2024001&pageSize=1', { token }); assert.equal(filtered.data.total, 1); assert.equal(filtered.data.list[0].studentCode, 'SV2024001');
  const page = await call('/api/students?current=2&pageSize=2', { token }); assert.equal(page.data.list.length, 2); assert.equal(page.data.current, 2);
  for (const changes of [{ dateOfBirth: '2005-02-31' }, { email: 'invalid' }, { enrollmentYear: 1 }, { status: 'invalid' }, { fullName: ' ' }]) assert.equal((await call('/api/students', { token, method: 'POST', data: { ...newStudent, ...changes } })).status, 400);
});

test('logout and password changes invalidate sessions', async t => {
  const { call, login } = await fixture(t);
  const first = await login('teacher'); const second = await login('teacher');
  assert.equal((await call('/api/auth/logout', { token: first.token, method: 'POST' })).status, 200);
  assert.equal((await call('/api/auth/me', { token: first.token })).status, 401);
  assert.equal((await call('/api/auth/change-password', { token: second.token, method: 'POST', data: { oldPassword: '123456', newPassword: 'NewPassword123!' } })).status, 200);
  assert.equal((await call('/api/auth/me', { token: second.token })).status, 401);
  await login('teacher', 'NewPassword123!');
  assert.equal((await call('/api/auth/login', { method: 'POST', data: { username: 'teacher', password: '123456' } })).status, 401);
});

test('separate frontend origins support CORS and disallow unconfigured origins', async t => {
  const { call } = await fixture(t);
  const allowed = await call('/api/students', { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' } });
  assert.equal(allowed.status, 204); assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal((await call('/api/health', { headers: { Origin: 'https://untrusted.example' } })).status, 403);
});

test('billing HTTP confirmation survives retries and restart without duplicate charges and keeps family access scoped', async t => {
  const { call, login, restart } = await fixture(t);
  const admin = await login('admin'), teacher = await login('teacher'), student = await login('student');
  const create = async (resource, data) => {
    const response = await call('/api/v1/' + resource, { token: admin.token, method: 'POST', data });
    assert.equal(response.status, 200, response.message); return response.data;
  };
  const branch = await create('branches', { name: 'Billing QA', address: 'Test' });
  const subject = await create('subjects', { name: 'Billing math' });
  const course = await create('courses', { name: 'Term', subjectId: subject.id, level: '9' });
  const group = await create('classes', { name: 'Billing class', branchId: branch.id, courseId: course.id, teacherId: teacher.user.id, capacity: 10 });
  await create('enrollments', { classId: group.id, studentId: student.user.studentId });
  const plan = await create('billing-plans', { classId: group.id, name: 'Flat fee', mode: 'fixed_period', rate: 500000 });
  const input = { planId: plan.id, periodStart: '2030-01-01', periodEnd: '2030-01-31', dueDate: '2030-01-05' };
  assert.equal((await call('/api/v1/billing-plans')).status, 401);
  assert.equal((await call('/api/v1/billing-plans', { token: student.token })).status, 403);
  assert.equal((await call('/api/v1/billing/preview', { token: teacher.token, method: 'POST', data: input })).status, 403);
  const preview = await call('/api/v1/billing/preview', { token: admin.token, method: 'POST', data: input });
  assert.equal(preview.status, 200, preview.message); assert.equal(preview.data.total, 500000);
  const confirmation = { ...input, fingerprint: preview.data.fingerprint, reviewed: true, requestId: 'billing-http-retry' };
  const confirm = () => call('/api/v1/billing/confirm', { token: admin.token, method: 'POST', data: confirmation });
  const [first, retry] = await Promise.all([confirm(), confirm()]);
  assert.equal(first.status, 200, first.message); assert.equal(retry.status, 200, retry.message);
  assert.equal(first.data.id, retry.data.id); assert.equal(first.data.chargeCount, 1);
  await restart();
  assert.equal((await confirm()).data.id, first.data.id);
  assert.equal((await call('/api/v1/charges', { token: student.token })).data.length, 1);
  const charge = await call('/api/v1/charges/' + first.data.chargeIds[0], { token: student.token });
  assert.equal(charge.data.total, 500000); assert.equal(charge.data.billing.planRevision, 1);
  const report = await call('/api/v1/reports/finance', { token: student.token });
  assert.equal(report.status, 200, report.message); assert.equal(report.data.summary.balance, 500000);
  assert.equal((await call('/api/v1/reports/finance', { token: teacher.token })).status, 403);
  assert.equal((await call('/api/v1/reports/attendance?studentId=forged', { token: student.token })).status, 404);
  assert.equal((await call('/api/v1/reports/options')).status, 401);
  assert.equal((await call('/api/v1/billing/runs', { token: student.token })).status, 403);
  const runs = await call('/api/v1/billing/runs', { token: admin.token });
  assert.equal(runs.data.length, 1);
  const changedKey = await call('/api/v1/billing/confirm', { token: admin.token, method: 'POST', data: { ...confirmation, requestId: 'different-key' } });
  assert.equal(changedKey.status, 409);
});

test('notification policy, suppression, retry audit and preferences persist across HTTP restarts without duplicate inbox records', async t => {
  const { call, login, restart } = await fixture(t);
  const admin = await login('admin'), teacher = await login('teacher'), student = await login('student');
  const create = async (resource, data) => {
    const result = await call('/api/v1/' + resource, { token: admin.token, method: 'POST', data });
    assert.equal(result.status, 200, result.message); return result.data;
  };
  const branch = await create('branches', { name: 'Notify branch', address: 'Test' });
  const subject = await create('subjects', { name: 'Notify math' });
  const course = await create('courses', { name: 'Term', subjectId: subject.id, level: '9' });
  const group = await create('classes', { name: 'Notify class', branchId: branch.id, courseId: course.id, teacherId: teacher.user.id, capacity: 10 });
  await create('enrollments', { classId: group.id, studentId: student.user.studentId });
  const global = await call('/api/v1/notifications/settings', { token: admin.token });
  global.data.events.finance.in_app = false; global.data.events.finance.zalo = true;
  assert.equal((await call('/api/v1/notifications/settings', { token: student.token })).status, 403);
  const policy = await call('/api/v1/notifications/settings', { token: admin.token, method: 'PUT', data: {
    revision: global.data.revision, events: global.data.events, reason: 'Test suppression and unconnected channel',
  } });
  assert.equal(policy.status, 200, policy.message);
  const charge = await create('charges', { classId: group.id, studentId: student.user.studentId, description: 'Notify fee', amount: 100000, dueDate: '2030-01-01' });
  assert.equal((await call('/api/v1/notifications', { token: student.token })).data.length, 0);
  assert.equal((await call('/api/v1/charges/' + charge.id, { token: student.token })).data.total, 100000);
  const blocked = await call('/api/v1/notifications/deliveries?channel=zalo&status=blocked', { token: admin.token });
  assert.equal(blocked.data.total, 1);
  const suppressed = await call('/api/v1/notifications/deliveries?channel=in_app&status=suppressed', { token: admin.token });
  assert.equal(suppressed.data.total, 1);
  assert.equal((await call('/api/v1/notifications/deliveries', { token: teacher.token })).data.total, 0);
  const branchSettings = await call('/api/v1/notifications/settings?branchId=' + branch.id, { token: admin.token });
  branchSettings.data.events.finance.in_app = true;
  assert.equal((await call('/api/v1/notifications/settings', { token: admin.token, method: 'PUT', data: {
    ...branchSettings.data, reason: 'Enable branch inbox',
  } })).status, 200);
  const delivery = suppressed.data.list[0];
  const path = '/api/v1/notifications/deliveries/' + delivery.id + '/retry';
  const data = { revision: delivery.revision, requestId: 'notify-retry-http', reason: 'Reviewed current branch policy' };
  assert.equal((await call(path, { token: student.token, method: 'POST', data })).status, 404);
  const retry = () => call(path, { token: admin.token, method: 'POST', data });
  const [first, duplicate] = await Promise.all([retry(), retry()]);
  assert.equal(first.status, 200, first.message); assert.equal(duplicate.status, 200, duplicate.message);
  assert.equal(first.data.attempts.length, 2); assert.equal(duplicate.data.attempts.length, 2);
  const prefs = await call('/api/v1/notifications/preferences', { token: student.token });
  prefs.data.events.quiz.in_app = false;
  assert.equal((await call('/api/v1/notifications/preferences', { token: student.token, method: 'PUT', data: prefs.data })).status, 200);
  await restart();
  assert.equal((await retry()).data.attempts.length, 2);
  assert.equal((await call('/api/v1/notifications', { token: student.token })).data.length, 1);
  assert.equal((await call('/api/v1/notifications/preferences', { token: student.token })).data.events.quiz.in_app, false);
  assert.equal((await call('/api/v1/notifications/settings?branchId=' + branch.id, { token: admin.token })).data.history.length, 1);
  assert.equal((await call('/api/v1/notifications/read-all', { token: student.token, method: 'POST', data: {} })).status, 200);
  assert.ok((await call('/api/v1/notifications', { token: student.token })).data[0].readAt);
});

test('acceptance: six roles see scoped reports and notifications while ledger and released grades reconcile across restart and access revocation', async t => {
 const {call,login,restart}=await fixture(t);
 const admin=await login('admin'),teacher=await login('teacher'),student=await login('student');
 const post=async(path,data,token=admin.token,method='POST')=>{
  const r=await call(path,{token,method,data});assert.equal(r.status,200,r.message);return r.data;
 };
 const create=(resource,data)=>post('/api/v1/'+resource,data);
 const b1=await create('branches',{name:'Acceptance A',address:'QA'}),b2=await create('branches',{name:'Acceptance B',address:'QA'});
 const room1=await create('rooms',{name:'R1',branchId:b1.id,capacity:10}),room2=await create('rooms',{name:'R2',branchId:b2.id,capacity:10});
 const subject=await create('subjects',{name:'Acceptance math'});
 const course=await create('courses',{name:'QA course',subjectId:subject.id,level:'9'});
 const otherTeacher=await post('/api/users',{username:'qa_teacher',email:'qa_teacher@example.com',password:'qa-password123',role:'teacher',status:'active'});
 const a=await create('classes',{name:'Class A',branchId:b1.id,courseId:course.id,teacherId:teacher.user.id,capacity:10});
 const b=await create('classes',{name:'Class B',branchId:b2.id,courseId:course.id,teacherId:otherTeacher.id,capacity:10});
 for(const [classId,studentId] of [[a.id,'student-1'],[a.id,'student-2'],[b.id,'student-3']])await create('enrollments',{classId,studentId});
 const inputs={
  manager:{username:'qa_manager',email:'qa_manager@example.com',password:'qa-password123',role:'manager',status:'active',branchIds:[b1.id]},
  assistant:{username:'qa_assistant',email:'qa_assistant@example.com',password:'qa-password123',role:'assistant',status:'active',classIds:[a.id]},
  parent:{username:'qa_parent',email:'qa_parent@example.com',password:'qa-password123',role:'parent',status:'active',studentIds:['student-1']},
 };
 const actors={admin,teacher,student};
 for(const [role,input] of Object.entries(inputs)){await post('/api/users',input);actors[role]=await login(input.username,input.password);}
 const sessions=[];
 for(const [group,room,day] of [[a,room1,1],[b,room2,2]])sessions.push(await create('sessions',{classId:group.id,roomId:room.id,topic:'QA attendance',
  startsAt:new Date(Date.now()+day*86400000).toISOString(),endsAt:new Date(Date.now()+day*86400000+3600000).toISOString()}));
 for(const [index,session] of sessions.entries()){
  const path='/api/v1/sessions/'+session.id+'/attendance';
  const roster=(await call(path,{token:admin.token})).data;
  await post(path+'/finalize',{...roster,taughtContent:'QA content',entries:roster.entries.map(row=>({...row,status:index?'absent':'present'}))});
 }
 const charge=await create('charges',{classId:a.id,studentId:'student-1',description:'QA fee',amount:200,dueDate:'2030-01-01'});
 await create('charges',{classId:a.id,studentId:'student-2',description:'QA fee',amount:100,dueDate:'2030-01-01'});
 await create('charges',{classId:b.id,studentId:'student-3',description:'QA fee',amount:300,dueDate:'2030-01-01'});
 const paid=await post('/api/v1/payments',{chargeId:charge.id,amount:150,method:'cash',reference:'',requestId:'qa-matrix-payment'});
 const adjusted=await post('/api/v1/charges/'+charge.id+'/adjustments',{revision:paid.revision,delta:-20,reason:'QA discount'});
 await post('/api/v1/payments/'+adjusted.payments[0].id+'/refunds',{amount:30,reason:'QA refund',requestId:'qa-matrix-refund'});
 const assignment=await post('/api/v1/assignments',{classId:a.id,title:'QA homework',instructions:'QA',maxScore:10,allowLate:false,allowResubmit:true,
  dueAt:new Date(Date.now()+86400000).toISOString()},teacher.token);
 const hw='/api/v1/assignments/'+assignment.id;
 await post(hw+'/publish',{},teacher.token);
 const draft=await post(hw+'/submission',{revision:0,content:'Private submitted work',files:[]},student.token,'PUT');
 const submitted=await post(hw+'/submission/submit',{revision:draft.revision,requestId:'qa-matrix-submit'},student.token);
 const gradePath='/api/v1/submissions/'+submitted.id+'/grade';
 await post(gradePath,{versionId:submitted.versions[0].id,gradeRevision:0,score:8,feedback:'Draft feedback',publish:false},teacher.token);
 for(const actor of Object.values(actors)){
  const r=await call('/api/v1/reports/learning',{token:actor.token});assert.equal(r.status,200,r.message);
  assert.equal(r.data.homework[0].score,null);
  assert.equal(JSON.stringify(r.data).includes('Private submitted work'),false);
  assert.equal(JSON.stringify(r.data).includes('Draft feedback'),false);
 }
 await post(gradePath,{versionId:submitted.versions[0].id,gradeRevision:1,score:9,feedback:'Published',publish:true},teacher.token);
 await restart();
 const expectedAttendance={admin:3,manager:2,teacher:2,assistant:2,parent:1,student:1};
 const expectedDebt={admin:460,manager:160,parent:60,student:60};
 for(const [role,actor] of Object.entries(actors)){
  const r=await call('/api/v1/reports/attendance',{token:actor.token});assert.equal(r.status,200,r.message);
  assert.equal(r.data.summary.total,expectedAttendance[role],role);
  assert.equal((await call('/api/v1/reports/learning',{token:actor.token})).data.homework[0].score,9,role);
  const finance=await call('/api/v1/reports/finance',{token:actor.token});
  if(['teacher','assistant'].includes(role))assert.equal(finance.status,403,role);
  else {assert.equal(finance.status,200,finance.message);assert.equal(finance.data.summary.balance,expectedDebt[role],role);}
  if(role!=='admin')assert.equal((await call('/api/v1/reports/attendance?classId='+b.id,{token:actor.token})).status,404,role);
  const deliveries=await call('/api/v1/notifications/deliveries',{token:actor.token});
  assert.equal(deliveries.status,200);
  if(['teacher','assistant','parent','student'].includes(role))assert.ok(deliveries.data.list.every(row=>row.recipientId===actor.user.id));
  if(role==='manager')assert.ok(deliveries.data.list.every(row=>row.event.branchId===b1.id));
 }
 const oldInbox=(await call('/api/v1/notifications',{token:actors.parent.token})).data;
 assert.ok(oldInbox.length>0);
 await post('/api/users/'+actors.parent.user.id,{...inputs.parent,password:'',studentIds:[]},admin.token,'PUT');
 assert.equal((await call('/api/v1/reports/options',{token:actors.parent.token})).status,401);
 const parentAgain=await login(inputs.parent.username,inputs.parent.password);
 assert.equal((await call('/api/v1/reports/attendance',{token:parentAgain.token})).data.entries.length,0);
 assert.equal((await call('/api/v1/notifications',{token:parentAgain.token})).data.length,0);
 assert.equal((await call('/api/v1/notifications/'+oldInbox[0].id+'/read',{token:parentAgain.token,method:'POST',data:{}})).status,404);
});

test('browser auth sets an HttpOnly cookie and blocks untrusted writes', async t => {
  const { call } = await fixture(t);
  const origin = 'http://127.0.0.1:5173';
  const loginHeaders = { Origin: origin, 'X-Session-Mode': 'cookie' };
  const result = await call('/api/auth/login', {
    method: 'POST', headers: loginHeaders, data: { username: 'admin', password: '123456' },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.token, undefined);
  assert.equal(result.data.refreshToken, undefined);
  assert.equal(result.headers.get('access-control-allow-credentials'), 'true');
  const cookie = result.headers.get('set-cookie');
  assert.match(cookie, /; HttpOnly; SameSite=Strict/);
  assert.doesNotMatch(cookie, /Max-Age/);
  const Cookie = cookie.split(';')[0];
  assert.equal((await call('/api/auth/me', { headers: { Cookie } })).status, 200);
  assert.equal((await call('/api/auth/logout', { method: 'POST', headers: { Cookie } })).status, 403);
  assert.equal((await call('/api/auth/logout', {
    method: 'POST', headers: { Cookie, Origin: 'https://untrusted.example' },
  })).status, 403);
  const logout = await call('/api/auth/logout', { method: 'POST', headers: { Cookie, Origin: origin } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await call('/api/auth/me', { headers: { Cookie } })).status, 401);
});

test('large upload routes require a valid session before parsing input', async t => {
  const { call, login } = await fixture(t);
  const route = '/api/v1/submissions';
  const { token } = await login('admin');
  assert.equal((await call(route, { method: 'POST', data: [] })).status, 401);
  assert.equal((await call(route, { method: 'POST', token: '0'.repeat(64), data: [] })).status, 401);
  assert.equal((await call(route, { method: 'POST', token, data: [] })).status, 400);
});

test('administrators can configure student record permissions within role boundaries', async t => {
  const { call, login, restart } = await fixture(t);
  const admin = await login('admin'), teacher = await login('teacher'), student = await login('student');
  const set = (actor, role, permissions) => call('/api/roles/' + role, {
    method: 'PUT', token: actor.token, data: { permissions },
  });
  const me = actor => call('/api/auth/me', { token: actor.token });
  const editStudent = actor => call('/api/students/student-1', {
    method: 'PUT', token: actor.token, data: newStudent,
  });
  assert.equal((await set(teacher, 'teacher', ['read', 'edit'])).status, 403);
  assert.equal((await set(admin, 'admin', [])).status, 403);
  assert.equal((await set(admin, 'teacher', ['read', 'delete'])).status, 400);
  assert.equal((await set(admin, 'teacher', ['edit'])).status, 400);
  assert.equal((await set(admin, 'parent', ['read', 'edit'])).status, 400);
  assert.equal((await set(admin, 'teacher', ['read'])).status, 200);
  assert.deepEqual((await me(teacher)).data.permissions['/students'], ['read']);
  assert.equal((await editStudent(teacher)).status, 403);
  assert.equal((await set(admin, 'student', [])).status, 200);
  assert.equal((await call('/api/students/me', { token: student.token })).status, 403);
  assert.equal((await set(admin, 'manager', ['read', 'edit'])).status, 200);
  await call('/api/users', { method: 'POST', token: admin.token, data: {
    username: 'scopedmanager', email: 'scopedmanager@example.com', password: 'Test-only-password',
    role: 'manager', status: 'active', branchIds: [],
  } });
  const manager = await login('scopedmanager', 'Test-only-password');
  assert.deepEqual((await me(manager)).data.permissions['/students'], ['read', 'edit']);
  assert.equal((await editStudent(manager)).status, 403);
  await restart();
  assert.equal((await editStudent(teacher)).status, 403);
  assert.equal((await set(admin, 'teacher', ['read', 'edit'])).status, 200);
  assert.equal((await editStudent(teacher)).status, 200);
});

test('system calculation settings persist and default only new billing plans', async t => {
  const { call, login, restart } = await fixture(t);
  const admin = await login('admin'), teacher = await login('teacher');
  const route = '/api/v1/system-settings';
  const post = (resource, data) => call('/api/v1/' + resource, { method: 'POST', token: admin.token, data });
  assert.deepEqual((await call(route, { token: admin.token })).data, { tuitionMode: 'per_session', salaryMode: 'hourly' });
  const options = { tuitionMode: 'fixed_period', salaryMode: 'per_session' };
  assert.equal((await call(route, { method: 'PUT', token: teacher.token, data: options })).status, 403);
  assert.equal((await call(route, { method: 'PUT', token: admin.token, data: { ...options, salaryMode: 'month' } })).status, 400);
  const branch = await post('branches', { name: 'Config test branch', address: '1 Test Street' });
  const subject = await post('subjects', { name: 'Math' });
  const course = await post('courses', { name: 'Algebra', level: '9', subjectId: subject.data.id });
  const group = await post('classes', { name: 'Class 9', branchId: branch.data.id, courseId: course.data.id, teacherId: teacher.user.id, capacity: 10 });
  const input = { classId: group.data.id, name: 'Test billing', rate: 100000 };
  const old = await post('billing-plans', input);
  assert.equal(old.data.mode, 'per_session');
  assert.equal((await call(route, { method: 'PUT', token: admin.token, data: options })).status, 200);
  await restart();
  assert.deepEqual((await call(route, { token: admin.token })).data, options);
  assert.equal((await post('billing-plans', { ...input, name: 'New monthly plan' })).data.mode, 'fixed_period');
  assert.equal((await call('/api/v1/billing-plans/' + old.data.id, { token: admin.token })).data.mode, 'per_session');
  assert.equal((await post('billing-plans', { ...input, name: 'Override', mode: 'per_session' })).data.mode, 'per_session');
});
