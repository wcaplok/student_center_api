import { classAccess, linkedStudents } from '../access/policy.mjs';
import { centerRecords } from '../center/center.mjs';
import { attendanceRoster, reconcileBookings } from '../learning/workflow.mjs';
import { notifyFamily } from '../notifications/service.mjs';

const statuses = new Set(['unmarked', 'present', 'late', 'excused', 'absent']);

export function handleAttendance({ db, sessionId, finalize, method, user, input, fail }) {
  const state = db.state;
  const session = centerRecords(state, 'sessions').find(row => row.id === sessionId);
  const group = centerRecords(state, 'classes').find(row => row.id === session?.classId);
  const staff = ['admin', 'manager', 'teacher', 'assistant'].includes(user.role) && classAccess(user, group, state);
  const saved = centerRecords(state, 'attendance').find(row => row.sessionId === sessionId);
  const own = saved?.finalizedAt ? saved.entries.filter(row => linkedStudents(user).includes(row.studentId)) : [];
  const roster = session ? attendanceRoster(state, session) : [];

  if (!session || !group || (!staff && !(['student', 'parent'].includes(user.role) &&
      (own.length || roster.some(row => linkedStudents(user).includes(row.studentId)))))) {
    fail(404, 'Session not found');
  }
  const displayEntries = roster.map(entry => ({ ...entry, makeupStatus: centerRecords(state, 'makeupBookings').find(booking =>
    booking.studentId === entry.studentId && booking.sourceSessionId === sessionId && booking.status !== 'cancelled')?.status ?? null }));
  const view = { sessionId, topic: session.topic, version: saved?.version ?? 0, taughtContent: saved?.taughtContent ?? '',
    finalizedAt: saved?.finalizedAt ?? null, entries: displayEntries, canEdit: session.active && (!saved?.finalizedAt || ['admin', 'manager'].includes(user.role)) };
  if (!finalize && method === 'GET') {
    if (staff) return view;
    return { sessionId, finalizedAt: own.length ? view.finalizedAt : null, taughtContent: own.length ? view.taughtContent : '',
      entries: displayEntries.filter(entry => own.some(row => row.studentId === entry.studentId)), canEdit: false };
  }
  if (!staff) fail(403, 'Only assigned staff can record attendance');
  if ((finalize && method !== 'POST') || (!finalize && method !== 'PUT')) fail(405, 'Method not allowed');
  if (!view.canEdit) fail(409, 'Attendance is locked');
  if (input.version !== view.version) fail(409, 'Attendance has changed. Reload the session and try again');
  if (saved?.finalizedAt && finalize) fail(409, 'Attendance has already been finalized');
  if (typeof input.taughtContent !== 'string' || input.taughtContent.length > 4000) fail(400, 'Enter valid lesson content');
  const taughtContent = input.taughtContent.trim();
  const entriesById = new Map(roster.map(row => [row.studentId, row]));
  if (!Array.isArray(input.entries) || input.entries.length !== roster.length) fail(400, 'Submit the complete session roster');
  const entries = input.entries.map(row => {
    const original = row && entriesById.get(row.studentId);
    if (!original || !statuses.has(row.status)) fail(400, 'Invalid attendance entry');
    entriesById.delete(row.studentId);
    const lateMinutes = row.status === 'late' ? row.lateMinutes : null;
    if (row.status === 'late' && (!Number.isSafeInteger(lateMinutes) || lateMinutes < 1 || lateMinutes > 1440)) fail(400, 'Enter valid minutes late');
    if (typeof row.note !== 'string' || row.note.length > 500) fail(400, 'Invalid attendance note');
    return { ...original, status: row.status, lateMinutes, note: row.note.trim() };
  });
  const final = finalize || !!saved?.finalizedAt;
  if (final && (!taughtContent || entries.some(row => row.status === 'unmarked'))) fail(400, 'Enter lesson content and mark every student before finalizing');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (saved?.finalizedAt && (!reason || reason.length > 500)) fail(400, 'Provide a correction reason');
  const now = new Date().toISOString();
  const audit = saved?.finalizedAt ? [...saved.audit, {
    userId: user.id, at: now, reason, before: { taughtContent: saved.taughtContent, entries: saved.entries }, after: { taughtContent, entries },
  }] : [];
  const finalizedAt = saved?.finalizedAt ?? (finalize ? now : null);
  const version = view.version + 1;
  const record = { sessionId, taughtContent, entries, finalizedAt, version, audit, updatedAt: now, updatedBy: user.id };
  const before = structuredClone(state.center);
  state.center = { ...before, attendance: [...centerRecords(state, 'attendance').filter(row => row.sessionId !== sessionId), record] };
  try {
    reconcileBookings(state, sessionId);
    if (finalizedAt) for (const entry of entries) notifyFamily(state, entry.studentId, 'Attendance results have been published.', [], { type: 'attendance', classId: session.classId, sourceId: sessionId, key: sessionId + ':' + version });
    db.save();
  } catch (error) {
    state.center = before;
    throw error;
  }
  return { ...view, version, taughtContent, entries, finalizedAt, canEdit: !finalizedAt || ['admin', 'manager'].includes(user.role) };
}
