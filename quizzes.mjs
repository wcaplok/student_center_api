import { randomInt, randomUUID } from 'node:crypto';
import { rows, save, notifyFamily } from './learning-workflow.mjs';
import { classAccess } from './policy.mjs';
import { groupForStudy, studyStaff, studyAuthor, ownsStudent, enrolledForStudy, visibleStudy, studyText, studyDate, announceStudy } from './study-common.mjs';

function shuffle(values) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const target = randomInt(index + 1);
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}
const sameSet = (a, b) => a.length === b.length && a.every(value => b.includes(value));
function finishAttempt(state, attempt, now) {
  if (attempt.submittedAt) return;
  attempt.score = attempt.questions.reduce((sum, question) => {
    const selected = attempt.answers.find(answer => answer.questionId === question.id)?.optionIds ?? [];
    return sum + (sameSet(selected, question.correctOptionIds) ? question.points : 0);
  }, 0);
  attempt.maxScore = attempt.questions.reduce((sum, question) => sum + question.points, 0);
  attempt.submittedAt = new Date(Math.min(now, Date.parse(attempt.endsAt))).toISOString();
  attempt.revision++;
  notifyFamily(state, attempt.studentId, 'A quiz attempt has been submitted. Results follow the quiz release policy.');
}
export function expireQuizAttempts(db, now = Date.now()) {
  const expired = rows(db.state, 'quizAttempts').filter(row => !row.submittedAt && (Date.parse(row.endsAt) <= now ||
    !enrolledForStudy(db.state, rows(db.state, 'quizzes').find(quiz => quiz.id === row.quizId), row.studentId, now)));
  if (expired.length) save(db, () => expired.forEach(attempt => {
    if (Date.parse(attempt.endsAt) > now) {
      attempt.endsAt = new Date(now).toISOString();
      attempt.endedReason = 'Enrollment is paused or withdrawn';
    }
    finishAttempt(db.state, attempt, now);
  }));
}

export function handleQuizzes({ db, user, path, method, input, fail, now = Date.now() }) {
  expireQuizAttempts(db, now);
  const state = db.state;
  const quizById = id => rows(state, 'quizzes').find(row => row.id === id);
  const staffAccess = quiz => studyStaff(user) && classAccess(user, groupForStudy(state, quiz), state);
  const released = quiz => quiz.resultRelease === 'immediate' || Date.parse(quiz.closesAt) <= now;
  const attemptView = attempt => {
    const quiz = quizById(attempt.quizId);
    const resultVisible = !!attempt.submittedAt && (staffAccess(quiz) || released(quiz));
    return {
      id: attempt.id, quizId: quiz.id, title: quiz.title, studentId: attempt.studentId,
      studentName: state.students.find(row => row.id === attempt.studentId)?.fullName ?? attempt.studentId,
      startedAt: attempt.startedAt, endsAt: attempt.endsAt, submittedAt: attempt.submittedAt, revision: attempt.revision,
      endedReason: attempt.endedReason ?? null,
      serverTime: new Date(now).toISOString(), score: resultVisible ? attempt.score : null,
      maxScore: attempt.questions.reduce((sum, question) => sum + question.points, 0),
      questions: attempt.questions.map(({ correctOptionIds, ...question }) => ({ ...question,
        ...(resultVisible ? { correctOptionIds } : {}) })),
      answers: attempt.answers,
    };
  };
  const quizView = quiz => {
    const { questions, ...summary } = quiz;
    const ownAttempts = rows(state, 'quizAttempts').filter(row => row.quizId === quiz.id && row.studentId === user.studentId);
    const completed = ownAttempts.filter(row => row.submittedAt);
    return { ...summary, className: groupForStudy(state, quiz)?.name, questionCount: questions.length,
      maxScore: questions.reduce((sum, question) => sum + question.points, 0),
      canManage: studyAuthor(user, quiz, state), canAttempt: user.role === 'student' && !!quiz.publishedAt &&
        enrolledForStudy(state, quiz, user.studentId, now) && now >= Date.parse(quiz.opensAt) && now < Date.parse(quiz.closesAt) &&
        (ownAttempts.some(row => !row.submittedAt) || ownAttempts.length < quiz.maxAttempts),
      bestScore: released(quiz) && completed.length ? Math.max(...completed.map(row => row.score)) : null };
  };
  if (path === '/api/v1/quizzes' && method === 'GET') return rows(state, 'quizzes').filter(row => visibleStudy(user, row, state)).map(quizView);
  const quizMatch = path.match(/^\/api\/v1\/quizzes\/([^/]+)$/);
  if (quizMatch && method === 'GET') {
    const quiz = quizById(quizMatch[1]);
    if (!quiz || !studyAuthor(user, quiz, state)) fail(404, 'Quiz not found');
    return { ...quizView(quiz), questions: quiz.questions };
  }
  if (quizMatch && method === 'DELETE') {
    const quiz = quizById(quizMatch[1]);
    if (!quiz || !studyAuthor(user, quiz, state)) fail(404, 'Quiz not found');
    if (quiz.publishedAt) fail(409, 'Published quizzes are retained');
    return save(db, () => { state.center.quizzes = rows(state, 'quizzes').filter(row => row.id !== quiz.id); return null; });
  }
  if ((path === '/api/v1/quizzes' && method === 'POST') || (quizMatch && method === 'PUT')) {
    const existing = quizMatch && quizById(quizMatch[1]);
    if (quizMatch && (!existing || !studyAuthor(user, existing, state))) fail(404, 'Quiz not found');
    if (existing?.publishedAt) fail(409, 'Published quiz versions cannot be edited');
    if (existing && (input.revision !== existing.revision || existing.classId !== input.classId)) fail(409, 'Draft changed or class was replaced');
    if (!groupForStudy(state, input)?.active || !studyAuthor(user, input, state)) fail(403, 'Only assigned teachers and Admin can create quizzes');
    const opensAt = studyDate(input.opensAt, 'opening time', fail);
    const closesAt = studyDate(input.closesAt, 'closing time', fail);
    if (closesAt <= opensAt || Date.parse(closesAt) <= now) fail(400, 'Invalid quiz window');
    if (!Number.isSafeInteger(input.durationMinutes) || input.durationMinutes < 1 || input.durationMinutes > 240) fail(400, 'Duration must be 1–240 minutes');
    if (!Number.isSafeInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 5) fail(400, 'Allow 1–5 attempts');
    if (!['immediate', 'after_close'].includes(input.resultRelease)) fail(400, 'Invalid result release policy');
    if (!Array.isArray(input.questions) || !input.questions.length || input.questions.length > 50) fail(400, 'Add 1–50 questions');
    const questions = input.questions.map(question => {
      const prompt = studyText(question?.prompt, 'question', 4000, fail);
      if (!Array.isArray(question.options) || question.options.length < 2 || question.options.length > 8) fail(400, 'Add 2–8 answer choices');
      const options = question.options.map(text => ({ id: randomUUID(), text: studyText(text, 'answer choice', 1000, fail) }));
      if (typeof question.multiple !== 'boolean' || !Array.isArray(question.correctIndexes) || !question.correctIndexes.length ||
          new Set(question.correctIndexes).size !== question.correctIndexes.length ||
          question.correctIndexes.some(index => !Number.isSafeInteger(index) || !options[index]) ||
          (!question.multiple && question.correctIndexes.length !== 1)) fail(400, 'Select valid correct answers');
      if (!Number.isSafeInteger(question.points) || question.points < 1 || question.points > 100) fail(400, 'Question points must be 1–100');
      return { id: randomUUID(), prompt, options, multiple: question.multiple, points: question.points,
        correctOptionIds: question.correctIndexes.map(index => options[index].id) };
    });
    const quiz = { id: existing?.id ?? randomUUID(), revision: (existing?.revision ?? 0) + 1, classId: input.classId, title: studyText(input.title, 'title', 200, fail),
      opensAt, closesAt, durationMinutes: input.durationMinutes, maxAttempts: input.maxAttempts,
      resultRelease: input.resultRelease, questions, publishedAt: null, createdBy: existing?.createdBy ?? user.id, createdAt: existing?.createdAt ?? new Date(now).toISOString() };
    return save(db, () => { state.center = { ...state.center, quizzes: [...rows(state, 'quizzes').filter(row => row.id !== quiz.id), quiz] }; return quizView(quiz); });
  }
  const publish = path.match(/^\/api\/v1\/quizzes\/([^/]+)\/publish$/);
  if (publish && method === 'POST') {
    const quiz = quizById(publish[1]);
    if (!quiz || !studyAuthor(user, quiz, state)) fail(404, 'Quiz not found');
    if (quiz.publishedAt) return quizView(quiz);
    if (!groupForStudy(state, quiz)?.active) fail(409, 'Class is no longer active');
    if (Date.parse(quiz.closesAt) <= now) fail(409, 'Quiz has already closed');
    return save(db, () => {
      quiz.publishedAt = new Date(now).toISOString();
      announceStudy(state, quiz, `New quiz: ${quiz.title}.`);
      return quizView(quiz);
    });
  }
  const attempts = path.match(/^\/api\/v1\/quizzes\/([^/]+)\/attempts$/);
  if (attempts) {
    const quiz = quizById(attempts[1]);
    if (!quiz?.publishedAt || !visibleStudy(user, quiz, state)) fail(404, 'Quiz not found');
    if (method === 'GET') return rows(state, 'quizAttempts').filter(row => row.quizId === quiz.id &&
      (staffAccess(quiz) || ownsStudent(user, row.studentId))).map(attemptView);
    if (method !== 'POST') fail(405, 'Method not allowed');
    if (user.role !== 'student' || !enrolledForStudy(state, quiz, user.studentId, now)) fail(403, 'Only enrolled students can take a quiz');
    if (now < Date.parse(quiz.opensAt) || now >= Date.parse(quiz.closesAt)) fail(409, 'Quiz is outside its time window');
    const previous = rows(state, 'quizAttempts').filter(row => row.quizId === quiz.id && row.studentId === user.studentId);
    const current = previous.find(row => !row.submittedAt);
    if (current) return attemptView(current);
    if (previous.length >= quiz.maxAttempts) fail(409, 'No attempts remaining');
    const attempt = { id: randomUUID(), quizId: quiz.id, studentId: user.studentId, revision: 0,
      startedAt: new Date(now).toISOString(), endsAt: new Date(Math.min(Date.parse(quiz.closesAt), now + quiz.durationMinutes * 60000)).toISOString(),
      submittedAt: null, questions: shuffle(quiz.questions).map(question => ({ ...structuredClone(question), options: shuffle(question.options) })), answers: [] };
    return save(db, () => {
      state.center = { ...state.center, quizAttempts: [...rows(state, 'quizAttempts'), attempt] };
      return attemptView(attempt);
    });
  }
  const match = path.match(/^\/api\/v1\/attempts\/([^/]+)(?:\/(answers|submit))?$/);
  if (match) {
    const attempt = rows(state, 'quizAttempts').find(row => row.id === match[1]);
    const quiz = attempt && quizById(attempt.quizId);
    if (!attempt || !(staffAccess(quiz) || ownsStudent(user, attempt.studentId))) fail(404, 'Attempt not found');
    if (method === 'GET' && !match[2]) return attemptView(attempt);
    if (user.role !== 'student' || attempt.studentId !== user.studentId) fail(403, 'Only the student can change this attempt');
    if (match[2] === 'submit' && method === 'POST') {
      if (attempt.submittedAt) return attemptView(attempt);
      return save(db, () => { finishAttempt(state, attempt, now); return attemptView(attempt); });
    }
    if (match[2] === 'answers' && method === 'PUT') {
      if (attempt.submittedAt) fail(409, 'Attempt has ended');
      if (input.revision !== attempt.revision) fail(409, 'Answers changed on another device. Reload the attempt');
      const question = attempt.questions.find(row => row.id === input.questionId);
      if (!question || !Array.isArray(input.optionIds) || new Set(input.optionIds).size !== input.optionIds.length ||
          input.optionIds.some(id => !question.options.some(option => option.id === id)) ||
          (!question.multiple && input.optionIds.length > 1)) fail(400, 'Invalid answer choices');
      return save(db, () => {
        attempt.answers = [...attempt.answers.filter(row => row.questionId !== question.id), { questionId: question.id, optionIds: [...input.optionIds] }];
        attempt.revision++;
        return attemptView(attempt);
      });
    }
    fail(405, 'Method not allowed');
  }
  fail(405, 'Method not allowed');
}
