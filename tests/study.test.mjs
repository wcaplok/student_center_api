import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleHomework } from '../src/modules/study/homework.mjs';
import { handleQuizzes, expireQuizAttempts } from '../src/modules/study/quizzes.mjs';

function fixture() {
  const teacher = { id: 'teacher', role: 'teacher', status: 'active' };
  const otherTeacher = { id: 'other', role: 'teacher', status: 'active' };
  const student = { id: 'student', role: 'student', studentId: 's1', status: 'active' };
  const peer = { id: 'peer', role: 'student', studentId: 's2', status: 'active' };
  const parent = { id: 'parent', role: 'parent', studentIds: ['s1'], status: 'active' };
  const assistant = { id: 'assistant', role: 'assistant', classIds: ['class'], status: 'active', canGrade: false };
  const db = { state: {
    users: [teacher, otherTeacher, student, peer, parent, assistant],
    students: [{ id: 's1', fullName: 'One' }, { id: 's2', fullName: 'Two' }],
    center: { classes: [{ id: 'class', name: 'Class A', teacherId: teacher.id, active: true }],
      enrollments: [{ studentId: 's1', classId: 'class', active: true }, { studentId: 's2', classId: 'class', active: true }] },
  }, save() {} };
  const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };
  const homework = (path, method = 'GET', input = {}, user = teacher) => handleHomework({ db, user, path: '/api/v1/' + path, method, input, fail });
  const quiz = (path, method = 'GET', input = {}, user = teacher, now = Date.now()) => handleQuizzes({ db, user, path: '/api/v1/' + path, method, input, fail, now });
  return { db, teacher, otherTeacher, student, peer, parent, assistant, homework, quiz };
}
const denied = (fn, status) => assert.throws(fn, error => error.status === status);
const assignmentInput = () => ({
  classId: 'class', title: 'Solve equations', instructions: 'Show your work.',
  dueAt: new Date(Date.now() + 86400000).toISOString(), maxScore: 10, allowLate: false, allowResubmit: true,
});
const image = { name: 'page.jpg', mime: 'image/jpeg', base64: readFileSync(new URL('./fixtures/avatar.jpg', import.meta.url)).toString('base64') };
const quizInput = now => ({
  classId: 'class', title: 'Algebra quiz', opensAt: new Date(now - 1000).toISOString(),
  closesAt: new Date(now + 120000).toISOString(), durationMinutes: 1, maxAttempts: 2, resultRelease: 'after_close',
  questions: [
    { prompt: '2 + 2 = ?', options: ['4', '5'], correctIndexes: [0], multiple: false, points: 3 },
    { prompt: 'Choose even numbers', options: ['2', '3', '4'], correctIndexes: [0, 2], multiple: true, points: 7 },
  ],
});

test('homework preserves draft privacy, uploaded files, submission versions and published grades', () => {
  const f = fixture();
  const assignment = f.homework('assignments', 'POST', assignmentInput());
  assert.equal(f.homework('assignments', 'GET', {}, f.student).length, 0);
  denied(() => f.homework('assignments', 'POST', assignmentInput(), f.otherTeacher), 403);
  f.homework(`assignments/${assignment.id}/publish`, 'POST');
  denied(() => f.homework(`assignments/${assignment.id}`, 'PUT', { ...assignmentInput(), revision: assignment.revision }), 409);
  const endpoint = `assignments/${assignment.id}/submission`;
  const draft = f.homework(endpoint, 'PUT', { revision: 0, content: 'My answer', files: [image] }, f.student);
  const fileId = draft.draft.files[0].id;
  assert.equal(f.homework(`assignments/${assignment.id}/submissions`, 'GET', {}, f.parent).length, 0);
  denied(() => f.homework('submission-files/' + fileId, 'GET', {}, f.parent), 404);
  denied(() => f.homework(endpoint, 'PUT', { revision: 0, content: 'Other', files: [{ id: fileId }] }, f.peer), 403);
  denied(() => f.homework(endpoint, 'PUT', { revision: 0, content: 'Stale', files: [] }, f.student), 409);
  const submitted = f.homework(endpoint + '/submit', 'POST', { revision: draft.revision, requestId: 'first-request' }, f.student);
  assert.equal(submitted.versions.length, 1);
  assert.equal(f.homework(endpoint + '/submit', 'POST', { revision: draft.revision, requestId: 'first-request' }, f.student).versions.length, 1);
  assert.equal(f.homework('submission-files/' + fileId, 'GET', {}, f.parent).base64, image.base64);
  denied(() => f.homework('submission-files/' + fileId, 'GET', {}, f.peer), 404);
  const gradePath = 'submissions/' + submitted.id + '/grade';
  const gradeInput = { versionId: submitted.versions[0].id, gradeRevision: 0, score: 8, feedback: 'Good', publish: false };
  denied(() => f.homework(gradePath, 'POST', gradeInput, f.assistant), 404);
  f.assistant.canGrade = true;
  f.homework(gradePath, 'POST', gradeInput, f.assistant);
  let parentView = f.homework(`assignments/${assignment.id}/submissions`, 'GET', {}, f.parent)[0];
  assert.equal(parentView.versions[0].grade, null);
  assert.equal(parentView.versions[0].gradeHistory, undefined);
  denied(() => f.homework(gradePath, 'POST', gradeInput), 409);
  f.homework(gradePath, 'POST', { ...gradeInput, gradeRevision: 1, publish: true });
  parentView = f.homework(`assignments/${assignment.id}/submissions`, 'GET', {}, f.parent)[0];
  assert.equal(parentView.versions[0].grade.score, 8);
  assert.equal(parentView.versions[0].gradeHistory, undefined);
  f.homework(gradePath, 'POST', { ...gradeInput, gradeRevision: 2, score: 9, feedback: 'Draft correction', publish: false });
  parentView = f.homework(`assignments/${assignment.id}/submissions`, 'GET', {}, f.parent)[0];
  assert.equal(parentView.versions[0].grade.score, 8);
  assert.equal(parentView.versions[0].publishedGrade, undefined);
  const secondDraft = f.homework(endpoint, 'PUT', { revision: submitted.revision, content: 'Improved answer', files: [{ id: fileId }] }, f.student);
  const second = f.homework(endpoint + '/submit', 'POST', { revision: secondDraft.revision, requestId: 'second-request' }, f.student);
  assert.equal(second.versions.length, 2);
  assert.equal(second.versions[0].grade.score, 8);
  assert.equal(second.versions[1].grade, null);
});

test('homework enforces deadlines, immutable publication, attachment types and resubmission policies', () => {
  const f = fixture();
  const input = assignmentInput();
  const draft = f.homework('assignments', 'POST', input);
  const edited = f.homework('assignments/' + draft.id, 'PUT', { ...input, title: 'Updated', revision: draft.revision });
  assert.equal(edited.title, 'Updated');
  denied(() => f.homework('assignments/' + draft.id, 'PUT', { ...input, revision: draft.revision }), 409);
  f.homework('assignments/' + draft.id, 'DELETE');
  const assignment = f.homework('assignments', 'POST', { ...input, allowResubmit: false });
  f.homework('assignments/' + assignment.id + '/publish', 'POST');
  const endpoint = `assignments/${assignment.id}/submission`;
  denied(() => f.homework(endpoint, 'PUT', { revision: 0, content: '', files: [{ ...image, mime: 'application/pdf' }] }, f.student), 400);
  denied(() => f.homework(endpoint, 'PUT', { revision: 0, content: '', files: [{ ...image, name: '../page.jpg' }] }, f.student), 400);
  const own = f.homework(endpoint, 'PUT', { revision: 0, content: 'Answer', files: [] }, f.student);
  f.homework(endpoint + '/submit', 'POST', { revision: own.revision, requestId: 'request' }, f.student);
  denied(() => f.homework(endpoint, 'PUT', { revision: own.revision + 1, content: 'Again', files: [] }, f.student), 409);
  f.db.state.center.assignments.find(row => row.id === assignment.id).dueAt = new Date(Date.now() - 1000).toISOString();
  denied(() => f.homework(endpoint, 'PUT', { revision: 0, content: 'Late', files: [] }, f.peer), 409);
  denied(() => f.homework(endpoint + '/submit', 'POST', {}, f.parent), 404);
});

test('quizzes hide keys and scores until release, resume attempts and grade exact multiple-choice selections', () => {
  const f = fixture(), now = Date.now();
  const quiz = f.quiz('quizzes', 'POST', quizInput(now), f.teacher, now);
  assert.equal(f.quiz('quizzes', 'GET', {}, f.student, now).length, 0);
  f.quiz('quizzes/' + quiz.id + '/publish', 'POST', {}, f.teacher, now);
  const start = `quizzes/${quiz.id}/attempts`;
  let attempt = f.quiz(start, 'POST', {}, f.student, now);
  assert.equal(f.quiz(start, 'POST', {}, f.student, now).id, attempt.id);
  assert.equal(attempt.questions.some(row => 'correctOptionIds' in row), false);
  assert.equal('questions' in f.quiz('quizzes', 'GET', {}, f.student, now)[0], false);
  denied(() => f.quiz('attempts/' + attempt.id, 'GET', {}, f.peer, now), 404);
  denied(() => f.quiz('attempts/' + attempt.id + '/answers', 'PUT', {}, f.parent, now), 403);
  const saved = f.db.state.center.quizAttempts[0];
  for (const question of saved.questions) {
    attempt = f.quiz('attempts/' + attempt.id + '/answers', 'PUT', {
      revision: attempt.revision, questionId: question.id, optionIds: question.correctOptionIds,
    }, f.student, now + 1000);
  }
  const finished = f.quiz('attempts/' + attempt.id + '/submit', 'POST', {}, f.student, now + 2000);
  assert.equal(finished.score, null);
  assert.equal(finished.questions.some(row => 'correctOptionIds' in row), false);
  assert.equal(f.quiz('attempts/' + attempt.id + '/submit', 'POST', {}, f.student, now + 3000).submittedAt, finished.submittedAt);
  assert.equal(f.quiz('attempts/' + attempt.id, 'GET', {}, f.teacher, now + 3000).score, 10);
  const released = f.quiz('attempts/' + attempt.id, 'GET', {}, f.parent, now + 121000);
  assert.equal(released.score, 10);
  assert.ok(released.questions.every(row => row.correctOptionIds.length));
});

test('quiz expiry uses saved answers and immutable snapshots, while late writes and excess attempts are rejected', () => {
  const f = fixture(), now = Date.now();
  const quiz = f.quiz('quizzes', 'POST', { ...quizInput(now), resultRelease: 'immediate' }, f.teacher, now);
  f.quiz('quizzes/' + quiz.id + '/publish', 'POST', {}, f.teacher, now);
  denied(() => f.quiz('quizzes/' + quiz.id, 'PUT', { ...quizInput(now), revision: quiz.revision }, f.teacher, now), 409);
  let attempt = f.quiz(`quizzes/${quiz.id}/attempts`, 'POST', {}, f.student, now);
  const snapshot = f.db.state.center.quizAttempts[0];
  const multiple = snapshot.questions.find(row => row.multiple);
  denied(() => f.quiz('attempts/' + attempt.id + '/answers', 'PUT', { revision: 0, questionId: multiple.id, optionIds: ['forged'] }, f.student, now), 400);
  attempt = f.quiz('attempts/' + attempt.id + '/answers', 'PUT', {
    revision: 0, questionId: multiple.id, optionIds: [multiple.correctOptionIds[0]],
  }, f.student, now + 1000);
  denied(() => f.quiz('attempts/' + attempt.id + '/answers', 'PUT', {
    revision: 0, questionId: multiple.id, optionIds: multiple.correctOptionIds,
  }, f.student, now + 2000), 409);
  expireQuizAttempts(f.db, now + 61000);
  const expired = f.quiz('attempts/' + attempt.id, 'GET', {}, f.student, now + 61000);
  assert.equal(expired.score, 0);
  assert.equal(expired.submittedAt, expired.endsAt);
  denied(() => f.quiz('attempts/' + attempt.id + '/answers', 'PUT', {
    revision: expired.revision, questionId: multiple.id, optionIds: multiple.correctOptionIds,
  }, f.student, now + 61000), 409);
  const second = f.quiz(`quizzes/${quiz.id}/attempts`, 'POST', {}, f.student, now + 62000);
  assert.equal(second.endsAt, new Date(now + 120000).toISOString());
  f.quiz('attempts/' + second.id + '/submit', 'POST', {}, f.student, now + 63000);
  denied(() => f.quiz(`quizzes/${quiz.id}/attempts`, 'POST', {}, f.student, now + 64000), 409);
  assert.equal(f.quiz('quizzes', 'GET', {}, f.student, now + 65000)[0].bestScore, 0);
});
