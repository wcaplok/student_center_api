import { randomUUID } from 'node:crypto';
import { classAccess, linkedStudents } from './policy.mjs';
import { notifyFamily } from './learning-workflow.mjs';

const fields = {
  branches: { name: 'text', address: 'text' },
  rooms: { name: 'text', branchId: 'branches', capacity: 'positive' },
  subjects: { name: 'text' },
  courses: { name: 'text', subjectId: 'subjects', level: 'text' },
  classes: { name: 'text', courseId: 'courses', branchId: 'branches', teacherId: 'teachers', capacity: 'positive' },
  enrollments: { classId: 'classes', studentId: 'students' },
  sessions: { classId: 'classes', roomId: 'rooms', topic: 'text', startsAt: 'date', endsAt: 'date' },
};

export function centerRecords(state, resource) {
  return state.center?.[resource] ?? [];
}

export function handleCenter({ db, resource, id, method, user, input, fail }) {
  if (!Object.hasOwn(fields, resource)) fail(404, 'Resource not found');
  const state = db.state;
  const records = key => centerRecords(state, key);
  const find = (key, value) => records(key).find(row => row.id === value);
  const admin = user.role === 'admin';
  const manager = user.role === 'manager';
  const visibleClass = row => classAccess(user, row, state);
  const branchAccess = branchId => admin || (manager && (user.branchIds ?? []).includes(branchId));
  const canRead = row => {
    if (admin) return true;
    if (manager && resource === 'branches') return branchAccess(row.id);
    if (manager && resource === 'rooms') return branchAccess(row.branchId);
    if (manager && ['subjects', 'courses'].includes(resource)) return true;
    if (resource === 'classes') return visibleClass(row);
    if (resource === 'sessions') return visibleClass(find('classes', row.classId)) ||
      records('makeupBookings').some(booking => booking.targetSessionId === row.id && booking.status !== 'cancelled' && linkedStudents(user).includes(booking.studentId));
    if (resource === 'enrollments') {
      return ['student', 'parent'].includes(user.role) ? linkedStudents(user).includes(row.studentId) : visibleClass(find('classes', row.classId));
    }
    return false;
  };
  const existing = id && find(resource, id);
  if (method === 'GET') {
    if (!admin && !manager && !['classes', 'sessions', 'enrollments'].includes(resource)) fail(403, 'Access denied');
    if (!id) return records(resource).filter(canRead);
    if (!existing || !canRead(existing)) fail(404, 'Record not found');
    return existing;
  }
  if (!admin && !(manager && ['rooms', 'classes', 'sessions', 'enrollments'].includes(resource))) fail(403, 'Access denied');
  if (!((method === 'POST' && !id) || (['PUT', 'DELETE'].includes(method) && id))) fail(405, 'Method not allowed');
  if (id && !existing) fail(404, 'Record not found');
  if (existing && !canRead(existing)) fail(404, 'Record not found');

  if (method === 'PUT' && !existing.active) fail(409, 'Archived records cannot be edited');
  const active = method !== 'DELETE';
  const values = {};
  if (method !== 'DELETE') {
    for (const [key, type] of Object.entries(fields[resource])) {
      const value = input[key];
      if (type === 'positive') {
        if (!Number.isSafeInteger(value) || value < 1) fail(400, `Invalid ${key}`);
      } else {
        if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) fail(400, `Invalid ${key}`);
        if (type === 'date' && (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value)))) fail(400, `Invalid ${key}`);
        if (type === 'teachers' && !state.users.some(row => row.id === value && row.role === 'teacher' && row.status === 'active')) fail(400, 'Select an active teacher');
        if (type === 'students' && !state.students.some(row => row.id === value && row.status === 'active')) fail(400, 'Select an active student');
        if (Object.hasOwn(fields, type) && !find(type, value)?.active) fail(400, `Select an active ${type} record`);
      }
      values[key] = type === 'date' ? new Date(value).toISOString() : typeof value === 'string' ? value.trim() : value;
    }
  }
  const row = { ...existing, ...values, id: id || randomUUID(), active };
  if (manager) {
    const branchId = ['rooms', 'classes'].includes(resource) ? row.branchId : find('classes', row.classId)?.branchId;
    if (!branchAccess(branchId)) fail(403, 'Select a record in your assigned branches');
    if (resource === 'sessions' && !branchAccess(find('rooms', row.roomId)?.branchId)) fail(403, 'Room is outside your branches');
    if (resource === 'enrollments' && !records('enrollments').some(item => item.active && item.studentId === row.studentId &&
      branchAccess(find('classes', item.classId)?.branchId))) fail(403, 'Student is outside your branches. Ask Admin to enroll the student first');
  }
  const others = records(resource).filter(item => item.id !== row.id && item.active);
  const overlaps = (a, b) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;
  const activeSessions = records('sessions').filter(item => item.active);
  const enrolled = classId => records('enrollments').filter(item => item.active && item.classId === classId);
  if (active && resource === 'enrollments') {
    if (existing && (row.classId !== existing.classId || row.studentId !== existing.studentId)) fail(409, 'Create a separate enrollment to change class or student');
    if (others.some(item => item.classId === row.classId && item.studentId === row.studentId)) fail(409, 'Student is already enrolled');
    if (others.filter(item => item.classId === row.classId).length >= find('classes', row.classId).capacity) fail(409, 'Class is full');
    if (activeSessions.some(session => session.classId === row.classId &&
      records('makeupBookings').filter(booking => booking.status === 'booked' && booking.targetSessionId === session.id).length +
      others.filter(item => item.classId === row.classId).length >= find('classes', row.classId).capacity)) fail(409, 'Seats are reserved for makeup students');
    const studentClasses = new Set(others.filter(item => item.studentId === row.studentId).map(item => item.classId));
    if (activeSessions.some(item => item.classId === row.classId && activeSessions.some(other =>
      studentClasses.has(other.classId) && overlaps(item, other)))) fail(409, 'Student already has a class at this time');
    if (activeSessions.some(session => session.classId === row.classId && records('makeupBookings').some(booking =>
      booking.status === 'booked' && booking.studentId === row.studentId &&
      (booking.targetSessionId === session.id || overlaps(session, find('sessions', booking.targetSessionId)))))) fail(409, 'Student has a makeup booking at this time');
  }
  if (active && resource === 'classes') {
    if (records('enrollments').filter(item => item.active && item.classId === row.id).length > row.capacity) fail(409, 'Capacity is below current enrollment');
    if (activeSessions.some(session => session.classId === row.id &&
        records('makeupBookings').filter(booking => booking.status === 'booked' && booking.targetSessionId === session.id).length + enrolled(row.id).length > row.capacity)) fail(409, 'Capacity is below reserved makeup seats');
    if (existing && ['branchId', 'courseId', 'teacherId'].some(key => existing[key] !== row[key]) &&
        (records('sessions').some(item => item.classId === row.id) || records('enrollments').some(item => item.classId === row.id))) fail(409, 'This class already has sessions or enrollments');
  }
  if (active && resource === 'sessions') {
    if (existing && records('makeupBookings').some(booking => booking.status !== 'cancelled' &&
        [booking.targetSessionId, booking.sourceSessionId].includes(id)) &&
        ['startsAt', 'endsAt', 'topic', 'roomId'].some(key => row[key] !== existing[key])) fail(409, 'This session has makeup history. Cancel pending bookings before rescheduling');
    if (existing && row.classId !== existing.classId) fail(409, 'A session cannot be moved to another class');
    const group = find('classes', row.classId);
    const room = find('rooms', row.roomId);
    if (room.branchId !== group.branchId || room.capacity < group.capacity) fail(400, 'Select a room at the class branch with enough seats');
    if (row.endsAt <= row.startsAt) fail(400, 'End must be after start');
    if (others.some(item => overlaps(item, row) &&
      (item.roomId === row.roomId || find('classes', item.classId)?.teacherId === group.teacherId))) fail(409, 'The room or teacher already has a session at this time');
    const studentIds = new Set(enrolled(row.classId).map(item => item.studentId));
    if (others.some(item => overlaps(item, row) && enrolled(item.classId).some(entry => studentIds.has(entry.studentId)))) fail(409, 'An enrolled student already has a class at this time');
    if (records('makeupBookings').some(booking => booking.status === 'booked' && studentIds.has(booking.studentId) &&
        booking.targetSessionId !== row.id && overlaps(row, find('sessions', booking.targetSessionId)))) fail(409, 'An enrolled student has a makeup booking at this time');
  }
  if (!active && existing && Object.entries(fields).some(([key, columns]) =>
    Object.entries(columns).some(([column, target]) => target === resource &&
      records(key).some(item => item.active && item[column] === id)))) fail(409, 'Archive dependent records first');
  if (!active && ((resource === 'branches' && state.users.some(account => (account.branchIds ?? []).includes(id))) ||
      (resource === 'classes' && state.users.some(account => (account.classIds ?? []).includes(id))))) fail(409, 'Remove account assignments before archiving');
  if (active && existing && resource === 'rooms' && records('sessions').some(item => item.active && item.roomId === id &&
      (row.branchId !== existing.branchId || row.capacity < (find('classes', item.classId)?.capacity ?? 0)))) fail(409, 'Room is assigned to scheduled sessions');
  if (active && resource === 'classes' && records('sessions').some(item => item.active && item.classId === row.id &&
      row.capacity > (find('rooms', item.roomId)?.capacity ?? 0))) fail(409, 'A scheduled room is too small');

  const before = structuredClone(state.center);
  state.center = { ...before, [resource]: [...records(resource).filter(item => item.id !== row.id), row] };
  try {
    if (!active && resource === 'sessions') {
      for (const booking of centerRecords(state, 'makeupBookings')) {
        if (booking.status === 'booked' && [booking.targetSessionId, booking.sourceSessionId].includes(id)) {
          booking.status = 'cancelled'; booking.cancelReason = 'Session cancelled';
          notifyFamily(state, booking.studentId, 'Your makeup session was cancelled. Please choose another available session.');
        }
      }
    }
    db.save();
  } catch (error) {
    state.center = before;
    throw error;
  }
  return row;
}
