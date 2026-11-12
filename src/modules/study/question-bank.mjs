import { randomUUID } from 'node:crypto';
import { rows, save } from '../../shared/state.mjs';
import { textValue } from '../../shared/validation.mjs';

export function bankSubjects(state, user) {
  if (user.role === 'admin') return rows(state, 'subjects').filter(row => row.active);
  if (user.role !== 'teacher') return [];
  const courses = rows(state, 'classes').filter(row => row.active && row.teacherId === user.id).map(row => row.courseId);
  const subjects = rows(state, 'courses').filter(row => row.active && courses.includes(row.id)).map(row => row.subjectId);
  return rows(state, 'subjects').filter(row => row.active && subjects.includes(row.id));
}
const author = user => ['admin', 'teacher'].includes(user.role);
const canRead = (state, user, row) => author(user) &&
  (user.role === 'admin' || bankSubjects(state, user).some(subject => subject.id === row.subjectId));
const canEdit = (state, user, row) => canRead(state, user, row) && (user.role === 'admin' || row.createdBy === user.id);

export function questionInput(input, fail) {
  const prompt = textValue(input?.prompt, 'question', 4000, fail);
  if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > 8) fail(400, 'Add 2–8 answer choices');
  const options = input.options.map(value => textValue(value, 'answer choice', 1000, fail));
  if (typeof input.multiple !== 'boolean' || !Array.isArray(input.correctIndexes) || !input.correctIndexes.length ||
      new Set(input.correctIndexes).size !== input.correctIndexes.length ||
      input.correctIndexes.some(index => !Number.isSafeInteger(index) || index < 0 || index >= options.length) ||
      (!input.multiple && input.correctIndexes.length !== 1)) fail(400, 'Select valid correct answers');
  if (!Number.isSafeInteger(input.points) || input.points < 1 || input.points > 100) fail(400, 'Question points must be 1–100');
  return { prompt, options, multiple: input.multiple, correctIndexes: [...input.correctIndexes], points: input.points };
}
export function bankQuestionForQuiz(state, user, input, classId, fail) {
  const row = rows(state, 'questionBank').find(row => row.id === input.bankQuestionId);
  if (!row || !row.active || !canRead(state, user, row)) fail(404, 'Bank question not found');
  const group = rows(state, 'classes').find(row => row.id === classId);
  const course = rows(state, 'courses').find(row => row.id === group?.courseId);
  if (!course || course.subjectId !== row.subjectId) fail(400, 'Question subject must match the quiz class');
  if (input.bankRevision !== row.revision) fail(409, 'Bank question changed. Select the current version again');
  return { ...questionInput(row, fail), sourceBankId: row.id, sourceBankRevision: row.revision };
}
export function handleQuestionBank({ db, user, path, method, input = {}, query = new URLSearchParams(), fail, now = Date.now() }) {
  if (!author(user)) fail(403, 'Only Admin and teachers can access the question bank');
  const state = db.state;
  let subjects = bankSubjects(state, user);
  if (query.get('classId')) {
    const group = rows(state, 'classes').find(row => row.id === query.get('classId') && row.active &&
      (user.role === 'admin' || row.teacherId === user.id));
    if (!group) fail(404, 'Class not found');
    const course = rows(state, 'courses').find(row => row.id === group.courseId);
    subjects = subjects.filter(row => row.id === course?.subjectId);
  }
  if (path === '/api/v1/question-bank/options' && method === 'GET') return subjects.map(({ id, name }) => ({ id, name }));
  const view = row => {
    const { history, ...data } = row;
    return { ...structuredClone(data), subjectName: rows(state, 'subjects').find(subject => subject.id === row.subjectId)?.name,
      canEdit: canEdit(state, user, row) };
  };
  if (path === '/api/v1/question-bank' && method === 'GET') {
    const search = (query.get('search') ?? '').toLowerCase().trim();
    return rows(state, 'questionBank').filter(row => canRead(state, user, row) &&
      (!query.get('classId') || subjects.some(subject => subject.id === row.subjectId)) &&
      (row.active || query.get('includeArchived') === 'true') &&
      (!query.get('subjectId') || row.subjectId === query.get('subjectId')) &&
      (!query.get('difficulty') || row.difficulty === query.get('difficulty')) &&
      (!query.get('level') || row.level.toLowerCase().includes(query.get('level').toLowerCase())) &&
      (!query.get('topic') || row.topic.toLowerCase().includes(query.get('topic').toLowerCase())) &&
      (!search || (row.prompt + ' ' + row.topic).toLowerCase().includes(search))).map(view);
  }
  const match = path.match(/^\/api\/v1\/question-bank\/([^/]+)(?:\/(archive))?$/);
  const existing = match && rows(state, 'questionBank').find(row => row.id === match[1]);
  if (match && method === 'GET' && !match[2]) {
    if (!existing || !canRead(state, user, existing)) fail(404, 'Bank question not found');
    return view(existing);
  }
  if ((path === '/api/v1/question-bank' && method === 'POST') || (match && method === 'PUT' && !match[2])) {
    if (match && (!existing || !canEdit(state, user, existing))) fail(404, 'Bank question not found');
    if (existing && (!existing.active || input.revision !== existing.revision)) fail(409, 'Question changed or was archived. Refresh');
    if (existing && input.subjectId !== existing.subjectId) fail(400, 'The subject of an existing question cannot change');
    if (!subjects.some(subject => subject.id === input.subjectId)) fail(403, 'Subject is outside your teaching scope');
    if (!['easy', 'medium', 'hard'].includes(input.difficulty)) fail(400, 'Invalid difficulty');
    const question = questionInput(input, fail);
    const record = { ...question, id: existing?.id ?? randomUUID(), subjectId: input.subjectId,
      topic: textValue(input.topic, 'topic', 120, fail), level: textValue(input.level, 'level', 120, fail),
      difficulty: input.difficulty, active: true, revision: (existing?.revision ?? 0) + 1,
      createdBy: existing?.createdBy ?? user.id, createdAt: existing?.createdAt ?? new Date(now).toISOString(),
      updatedBy: user.id, updatedAt: new Date(now).toISOString(), history: existing?.history ?? [] };
    if (existing) { const { history, ...before } = existing; record.history = [...history, before]; }
    return save(db, () => {
      state.center = { ...state.center, questionBank: [...rows(state, 'questionBank').filter(row => row.id !== record.id), record] };
      return view(record);
    });
  }
  if (match?.[2] === 'archive' && method === 'POST') {
    if (!existing || !canEdit(state, user, existing)) fail(404, 'Bank question not found');
    if (input.revision !== existing.revision) fail(409, 'Question changed. Refresh');
    if (!existing.active) return view(existing);
    const reason = textValue(input.reason, 'archive reason', 1000, fail);
    return save(db, () => {
      const { history, ...before } = existing;
      existing.history = [...history, before];
      Object.assign(existing, { active: false, revision: existing.revision + 1, archiveReason: reason,
        updatedBy: user.id, updatedAt: new Date(now).toISOString() });
      return view(existing);
    });
  }
  fail(405, 'Method not allowed');
}
