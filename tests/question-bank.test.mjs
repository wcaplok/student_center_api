import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleQuestionBank } from '../src/modules/study/question-bank.mjs';
import { handleQuizzes } from '../src/modules/study/quizzes.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const denied = (fn, status) => assert.throws(fn, error => error.status === status);
function fixture() {
  const admin = { id: 'admin', role: 'admin' }, teacher = { id: 't1', role: 'teacher' }, peer = { id: 't2', role: 'teacher' };
  const outsider = { id: 't3', role: 'teacher' }, student = { id: 'u1', role: 'student', studentId: 's1' };
  const db = { state: { users: [], students: [{ id: 's1' }], center: {
    subjects: [{ id: 'math', name: 'Math', active: true }, { id: 'english', name: 'English', active: true }],
    courses: [{ id: 'm1', subjectId: 'math', active: true }, { id: 'e1', subjectId: 'english', active: true }],
    classes: [{ id: 'a', name: 'A', courseId: 'm1', teacherId: 't1', active: true },
      { id: 'b', courseId: 'm1', teacherId: 't2', active: true }, { id: 'c', courseId: 'e1', teacherId: 't3', active: true }],
    enrollments: [{ studentId: 's1', classId: 'a', active: true }],
  } }, save() {} };
  const bank = (path = '', method = 'GET', input = {}, user = teacher, query = '') =>
    handleQuestionBank({ db, user, path: '/api/v1/question-bank' + path, method, input, query: new URLSearchParams(query), fail });
  const quiz = (path = '', method = 'GET', input = {}, user = teacher) =>
    handleQuizzes({ db, user, path: '/api/v1/quizzes' + path, method, input, fail });
  return { db, admin, teacher, peer, outsider, student, bank, quiz };
}
const question = () => ({ subjectId: 'math', level: '9', topic: 'Algebra', difficulty: 'easy',
  prompt: '2 + 2?', options: ['4', '5'], multiple: false, correctIndexes: [0], points: 3 });
const quizInput = questions => ({ classId: 'a', title: 'Bank quiz', opensAt: new Date(Date.now() - 1000).toISOString(),
  closesAt: new Date(Date.now() + 3600000).toISOString(), durationMinutes: 5, maxAttempts: 1, resultRelease: 'after_close', questions });

test('question bank shares by assigned subject, limits edits to author and denies answer-bank access to family and non-authors', () => {
  const f = fixture(), row = f.bank('', 'POST', question());
  assert.equal(f.bank('', 'GET', {}, f.peer)[0].canEdit, false);
  assert.equal(f.bank('', 'GET', {}, f.outsider).length, 0);
  assert.equal(f.bank('/options', 'GET', {}, f.teacher)[0].id, 'math');
  denied(() => f.bank('/' + row.id, 'GET', {}, f.outsider), 404);
  denied(() => f.bank('/' + row.id, 'PUT', { ...question(), revision: 1 }, f.peer), 404);
  denied(() => f.bank('', 'POST', { ...question(), subjectId: 'english' }), 403);
  for (const role of ['student', 'parent', 'manager', 'assistant']) {
    for (const [path, method, input] of [['', 'GET', {}], ['/options', 'GET', {}], ['/' + row.id, 'GET', {}],
      ['', 'POST', question()], ['/' + row.id, 'PUT', { ...question(), revision: 1 }], ['/' + row.id + '/archive', 'POST', { revision: 1, reason: 'x' }]]) {
      denied(() => f.bank(path, method, input, { id: role, role, canGrade: true, classIds: ['a'], studentIds: ['s1'] }), 403);
    }
  }
  assert.equal(f.bank('/' + row.id, 'PUT', { ...question(), prompt: 'Admin edit', revision: 1 }, f.admin).revision, 2);
  f.db.state.center.classes[0].teacherId = 'someone-else';
  assert.equal(f.bank().length, 0);
  denied(() => f.bank('/' + row.id, 'GET'), 404);
});

test('question edits and archive require revision, preserve history and support scoped filters', () => {
  const f = fixture(), row = f.bank('', 'POST', question());
  const updated = f.bank('/' + row.id, 'PUT', { ...question(), prompt: 'Even numbers?', options: ['2', '3', '4'], correctIndexes: [0, 2], multiple: true, revision: 1 });
  denied(() => f.bank('/' + row.id, 'PUT', { ...question(), revision: 1 }), 409);
  denied(() => f.bank('/' + row.id, 'PUT', { ...question(), subjectId: 'english', revision: 2 }), 400);
  assert.equal(f.bank('', 'GET', {}, f.teacher, 'search=even&difficulty=easy&level=9&topic=alg&subjectId=math').length, 1);
  assert.equal(f.bank('', 'GET', {}, f.teacher, 'classId=a').length, 1);
  denied(() => f.bank('', 'GET', {}, f.teacher, 'classId=c'), 404);
  denied(() => f.bank('/' + row.id + '/archive', 'POST', { revision: 1, reason: 'Old' }), 409);
  denied(() => f.bank('/' + row.id + '/archive', 'POST', { revision: 2, reason: '' }), 400);
  f.bank('/' + row.id + '/archive', 'POST', { revision: updated.revision, reason: 'Replaced' });
  assert.equal(f.bank().length, 0);
  assert.equal(f.bank('', 'GET', {}, f.teacher, 'includeArchived=true')[0].active, false);
  denied(() => f.bank('/' + row.id, 'PUT', { ...question(), revision: 3 }), 409);
  assert.equal(f.db.state.center.questionBank[0].history.length, 2);
  assert.equal(f.db.state.center.questionBank[0].history[0].prompt, '2 + 2?');
  assert.equal(f.bank('/' + row.id).history, undefined);
});

test('bank selections become immutable quiz and attempt snapshots; stale, mismatched or archived selections fail', () => {
  const f = fixture(), row = f.bank('', 'POST', question());
  const ref = { bankQuestionId: row.id, bankRevision: row.revision };
  denied(() => f.quiz('', 'POST', quizInput([{ ...ref, bankRevision: 0 }])), 409);
  const english = f.bank('', 'POST', { ...question(), subjectId: 'english' }, f.admin);
  denied(() => f.quiz('', 'POST', quizInput([{ bankQuestionId: english.id, bankRevision: 1 }])), 404);
  denied(() => f.quiz('', 'POST', quizInput([{ bankQuestionId: english.id, bankRevision: 1 }]), f.admin), 400);
  const draft = f.quiz('', 'POST', quizInput([ref]));
  const before = structuredClone(f.quiz('/' + draft.id).questions);
  const changed = f.bank('/' + row.id, 'PUT', { ...question(), prompt: 'Changed', correctIndexes: [1], revision: 1 });
  assert.deepEqual(f.quiz('/' + draft.id).questions, before);
  f.quiz('/' + draft.id + '/publish', 'POST');
  const attempt = f.quiz('/' + draft.id + '/attempts', 'POST', {}, f.student);
  assert.equal(attempt.questions[0].prompt, '2 + 2?');
  assert.equal(attempt.questions[0].correctOptionIds, undefined);
  f.bank('/' + row.id + '/archive', 'POST', { revision: changed.revision, reason: 'Replace' });
  assert.deepEqual(f.quiz('/' + draft.id).questions, before);
  assert.equal(f.db.state.center.quizAttempts[0].questions[0].correctOptionIds[0], before[0].correctOptionIds[0]);
  denied(() => f.quiz('', 'POST', quizInput([{ bankQuestionId: row.id, bankRevision: 3 }])), 404);
});

test('question validation rejects malformed choices, invalid keys, points and difficulty without writing', () => {
  const f = fixture();
  for (const change of [{ correctIndexes: [2] }, { correctIndexes: [-1] }, { correctIndexes: [0, 0] },
    { correctIndexes: [0, 1] }, { options: ['one'] }, { options: [null, 'two'] }, { points: 0 },
    { prompt: '' }, { multiple: 'yes' }, { topic: '' }, { level: '' }, { difficulty: 'unknown' }]) {
    denied(() => f.bank('', 'POST', { ...question(), ...change }), 400);
  }
  assert.equal(f.bank().length, 0);
});
