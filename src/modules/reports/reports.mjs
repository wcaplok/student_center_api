import { rows } from '../../shared/state.mjs';
import { classAccess, linkedStudents } from '../access/policy.mjs';
import { centerDate } from '../enrollments/policy.mjs';
import { handleFinance } from '../finance/ledger.mjs';

export function handleReports({ db, user, path, method, query = new URLSearchParams(), fail, now = Date.now() }) {
  if (method !== 'GET') fail(405, 'Reports are read-only');
  const state = db.state;
  const family = ['parent', 'student'].includes(user.role);
  if (!['admin','manager','teacher','assistant','parent','student'].includes(user.role)) fail(403, 'Reports are restricted');
  const groups = rows(state, 'classes').filter(group => classAccess(user, group, state));
  const own = linkedStudents(user);
  const group = id => groups.find(row => row.id === id);
  const canStudent = id => family ? own.includes(id) : rows(state, 'enrollments').some(row => row.studentId === id && group(row.classId));
  const name = id => state.students.find(row => row.id === id)?.fullName ?? id;
  const canFinance = ['admin','manager','parent','student'].includes(user.role);
  const branches = rows(state, 'branches').filter(branch => groups.some(row => row.branchId === branch.id));
  if (path === '/api/v1/reports/options') return {
    classes: groups.map(({ id, name, branchId }) => ({ id, name, branchId })),
    branches: branches.map(({ id, name }) => ({ id, name })),
    students: state.students.filter(row => canStudent(row.id)).map(({ id, fullName }) => ({ id, name: fullName })), canFinance,
  };
  const from = query.get('from') || null, to = query.get('to') || null;
  for (const value of [from,to].filter(Boolean)) if (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) fail(400, 'Use valid YYYY-MM-DD report dates');
  if (from && to && from > to) fail(400, 'Report start must not follow report end');
  const classId = query.get('classId'), studentId = query.get('studentId'), branchId = query.get('branchId');
  if (classId && !group(classId) || studentId && !canStudent(studentId) || branchId && !branches.some(row => row.id === branchId)) fail(404, 'Report filter is outside your scope');
  const inDates = value => { const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : centerDate(value); return (!from || day >= from) && (!to || day <= to); };
  const allowed = row => !!group(row.classId) && (!family || own.includes(row.studentId)) &&
    (!classId || row.classId === classId) && (!studentId || row.studentId === studentId) &&
    (!branchId || group(row.classId).branchId === branchId);
  const describe = row => ({ ...row, studentName: name(row.studentId), className: group(row.classId)?.name });
  if (path === '/api/v1/reports/attendance') {
    const entries = rows(state, 'attendance').filter(row => row.finalizedAt).flatMap(record => {
      const session = rows(state, 'sessions').find(row => row.id === record.sessionId);
      if (!session || !inDates(session.startsAt)) return [];
      return record.entries.filter(entry => allowed({ classId: session.classId, studentId: entry.studentId }))
        .map(entry => describe({ sessionId: session.id, classId: session.classId, studentId: entry.studentId,
          startsAt: session.startsAt, topic: session.topic, status: entry.status, lateMinutes: entry.lateMinutes ?? null,
          makeup: !!entry.makeupBookingId }));
    });
    const counts = Object.fromEntries(['present','late','excused','absent'].map(status => [status, entries.filter(row => row.status === status).length]));
    return { entries, summary: { ...counts, total: entries.length,
      attendanceRate: entries.length ? (counts.present + counts.late) / entries.length * 100 : null } };
  }
  if (path === '/api/v1/reports/learning') {
    const homework = rows(state, 'submissions').flatMap(root => {
      const assignment = rows(state, 'assignments').find(row => row.id === root.assignmentId && row.publishedAt);
      const version = root.versions?.at(-1);
      if (!assignment || !version || !allowed({ classId: assignment.classId, studentId: root.studentId }) || !inDates(version.submittedAt)) return [];
      const grade = version.publishedGrade ?? (version.grade?.publishedAt ? version.grade : null);
      return [describe({ id: root.id, classId: assignment.classId, studentId: root.studentId, title: assignment.title,
        submittedAt: version.submittedAt, late: version.late, versionCount: root.versions.length,
        score: grade?.score ?? null, maxScore: assignment.maxScore })];
    });
    const quizzes = rows(state, 'quizAttempts').flatMap(attempt => {
      const quiz = rows(state, 'quizzes').find(row => row.id === attempt.quizId && row.publishedAt);
      if (!quiz || !attempt.submittedAt || !allowed({ classId: quiz.classId, studentId: attempt.studentId }) || !inDates(attempt.submittedAt)) return [];
      const released = quiz.resultRelease === 'immediate' || Date.parse(quiz.closesAt) <= now;
      return [describe({ id: attempt.id, quizId: quiz.id, classId: quiz.classId, studentId: attempt.studentId, title: quiz.title,
        submittedAt: attempt.submittedAt, score: released ? attempt.score : null,
        maxScore: attempt.maxScore ?? attempt.questions.reduce((sum,row) => sum + row.points,0) })];
    });
    return { homework, quizzes, summary: { submissions: homework.length, lateSubmissions: homework.filter(row => row.late).length,
      publishedGrades: homework.filter(row => row.score !== null).length, completedAttempts: quizzes.length,
      releasedAttempts: quizzes.filter(row => row.score !== null).length } };
  }
  if (path === '/api/v1/reports/finance') {
    if (!canFinance) fail(403, 'Financial reports are restricted');
    const charges = handleFinance({ db, user, path: '/api/v1/charges', method: 'GET', input: {}, fail })
      .filter(row => allowed(row) && inDates(row.dueDate));
    const active = charges.filter(row => row.status !== 'void');
    const sum = field => active.reduce((total,row) => total + row[field],0);
    return { charges: charges.map(row => ({ id: row.id, classId: row.classId, className: row.className,
      studentId: row.studentId, studentName: row.studentName, description: row.description, dueDate: row.dueDate,
      total: row.total, received: row.received, refunded: row.refunded, paid: row.paid, balance: row.balance, status: row.status, overdue: row.overdue })),
      summary: { charges: active.length, voided: charges.length - active.length, total: sum('total'),
        received: sum('received'), refunded: sum('refunded'), paid: sum('paid'), balance: sum('balance'),
        overdueBalance: active.filter(row => row.overdue).reduce((sum,row) => sum + row.balance,0) } };
  }
  fail(404, 'Report not found');
}
