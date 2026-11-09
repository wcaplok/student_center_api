import { classAccess, linkedStudents } from './policy.mjs';
import { rows, notifyFamily } from './learning-workflow.mjs';

export const groupForStudy = (state, item) => rows(state, 'classes').find(group => group.id === item?.classId);
export const studyStaff = user => ['admin', 'manager', 'teacher', 'assistant'].includes(user.role);
export const studyAuthor = (user, item, state) => ['admin', 'teacher'].includes(user.role) && classAccess(user, groupForStudy(state, item), state);
export const studyGrader = (user, item, state) => studyAuthor(user, item, state) ||
  (user.role === 'assistant' && user.canGrade === true && classAccess(user, groupForStudy(state, item), state));
export const ownsStudent = (user, studentId) => linkedStudents(user).includes(studentId);
export const enrolledForStudy = (state, item, studentId) => rows(state, 'enrollments')
  .some(row => row.active && row.classId === item.classId && row.studentId === studentId);
export const visibleStudy = (user, item, state) => classAccess(user, groupForStudy(state, item), state) &&
  (item.publishedAt || studyAuthor(user, item, state));
export function studyText(value, label, limit, fail, optional = false) {
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) fail(400, `Invalid ${label}`);
  return value.trim();
}
export function studyDate(value, label, fail) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) fail(400, `Invalid ${label}`);
  return new Date(value).toISOString();
}
export function announceStudy(state, item, message) {
  for (const enrollment of rows(state, 'enrollments').filter(row => row.active && row.classId === item.classId)) {
    notifyFamily(state, enrollment.studentId, message);
  }
}
