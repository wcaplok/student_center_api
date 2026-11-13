import { rows } from '../../shared/state.mjs';
import { classForRecord, classAccess, linkedStudents, ownsStudent } from '../access/policy.mjs';
import { enrollmentActiveOn } from '../enrollments/policy.mjs';
import { notifyFamily } from '../notifications/service.mjs';

export const studyStaff = user => ['admin', 'manager', 'teacher', 'assistant'].includes(user.role);
export const studyAuthor = (user, item, state) => ['admin', 'teacher'].includes(user.role) && classAccess(user, classForRecord(state, item), state);
export const studyGrader = (user, item, state) => studyAuthor(user, item, state) ||
  (user.role === 'assistant' && user.canGrade === true && classAccess(user, classForRecord(state, item), state));
export const enrolledForStudy = (state, item, studentId, time = Date.now()) => rows(state, 'enrollments')
  .some(row => enrollmentActiveOn(row, time) && row.classId === item?.classId && row.studentId === studentId);
export function visibleStudy(user, item, state) {
  if (!classAccess(user, classForRecord(state, item), state)) return false;
  if (studyStaff(user)) return !!item.publishedAt || studyAuthor(user, item, state);
  if (!item.publishedAt) return false;
  const children = linkedStudents(user);
  return children.some(studentId => enrolledForStudy(state, item, studentId) || enrolledForStudy(state, item, studentId, item.publishedAt)) ||
    rows(state, 'submissions').some(row => row.assignmentId === item.id && children.includes(row.studentId)) ||
    rows(state, 'quizAttempts').some(row => row.quizId === item.id && children.includes(row.studentId));
}
export function announceStudy(state, item, message, type) {
  for (const enrollment of rows(state, 'enrollments').filter(row => enrollmentActiveOn(row) && row.classId === item.classId)) {
    notifyFamily(state, enrollment.studentId, message, [], { type, classId: item.classId, sourceId: item.id, key: item.id + ':published' });
  }
}

// Shared by the original handler and the SQL reader before loading attachment bytes.
export function canReadSubmissionFile(state, user, file) {
  const root = file && rows(state, 'submissions').find(row => row.id === file.submissionId);
  const assignment = root && rows(state, 'assignments').find(row => row.id === root.assignmentId);
  const ownDraft = user.role === 'student' && root?.studentId === user.studentId && root?.draft?.fileIds.includes(file?.id);
  const submitted = root?.versions.some(version => version.fileIds.includes(file?.id));
  return !!root && !!(ownDraft || (submitted && ((studyStaff(user) && classAccess(user, classForRecord(state, assignment), state)) || ownsStudent(user, root.studentId))));
}
