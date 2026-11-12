import { randomUUID } from 'node:crypto';
import { rows } from '../../shared/state.mjs';
import { classAccess, linkedStudents } from '../access/policy.mjs';

export const notificationTypes = ['attendance', 'leave', 'makeup', 'enrollment', 'homework', 'quiz', 'finance', 'general'];
export const notificationChannels = ['in_app', 'zalo', 'push'];
export const capabilities = { in_app: 'available', zalo: 'not_configured', push: 'not_configured' };
export const defaultEvents = () => Object.fromEntries(notificationTypes.map(type => [type, { in_app: true, zalo: false, push: false }]));
export const defaultPreferences = () => Object.fromEntries(notificationTypes.map(type => [type, { in_app: true, zalo: true, push: true }]));
export function policyFor(state, branchId) {
  const center = rows(state, 'notificationPolicies').find(row => row.scope === 'center');
  const branch = branchId && rows(state, 'notificationPolicies').find(row => row.scope === 'branch' && row.branchId === branchId);
  return branch?.events ?? center?.events ?? defaultEvents();
}
export function recipientAllowed(state, event, user) {
  if (!user || user.status !== 'active') return false;
  if (['parent', 'student'].includes(user.role)) return linkedStudents(user).includes(event.studentId);
  const group = rows(state, 'classes').find(row => row.id === event.classId);
  return user.role === 'admin' || !!group && classAccess(user, group, state);
}
export function notificationVisible(state, row, user) {
  if (row.recipientId !== user.id) return false;
  const event = row.eventId && rows(state, 'notificationEvents').find(event => event.id === row.eventId);
  return !row.eventId || !!event && recipientAllowed(state, event, user);
}
export function attemptDelivery(state, event, delivery, attempt = {}) {
  const user = state.users.find(row => row.id === delivery.recipientId);
  const preferences = rows(state, 'notificationPreferences').find(row => row.userId === delivery.recipientId)?.events ?? defaultPreferences();
  let status, reason;
  if (!recipientAllowed(state, event, user)) { status = 'blocked'; reason = 'Recipient is inactive or no longer has record access'; }
  else if (!policyFor(state, event.branchId)[event.type][delivery.channel]) { status = 'suppressed'; reason = 'Disabled by center or branch policy'; }
  else if (!preferences[event.type][delivery.channel]) { status = 'suppressed'; reason = 'Disabled by recipient preferences'; }
  else if (delivery.channel !== 'in_app') { status = 'blocked'; reason = 'Channel is not connected; no message was sent'; }
  else {
    status = 'delivered'; reason = 'Saved to the in-app inbox';
    let notification = rows(state, 'notifications').find(row => row.eventId === event.id && row.recipientId === user.id);
    if (!notification) {
      notification = { id: randomUUID(), eventId: event.id, eventType: event.type, studentId: event.studentId,
        classId: event.classId, recipientId: user.id, message: event.message, createdAt: new Date().toISOString(), readAt: null };
      state.center.notifications = [...rows(state, 'notifications'), notification];
    }
    delivery.notificationId = notification.id;
  }
  const at = new Date().toISOString();
  Object.assign(delivery, { status, reason, revision: (delivery.revision ?? 0) + 1, updatedAt: at,
    attempts: [...(delivery.attempts ?? []), { id: randomUUID(), at, status, reason, ...attempt }] });
  return delivery;
}
export function notifyFamily(state, studentId, message, extraIds = [], metadata = {}) {
  const type = metadata.type ?? 'general';
  if (!notificationTypes.includes(type)) throw new Error('Invalid notification event type');
  const key = metadata.key ?? randomUUID();
  const classId = metadata.classId ?? null;
  const existing = rows(state, 'notificationEvents').find(row => row.type === type && row.key === key && row.studentId === studentId);
  if (existing) {
    if (existing.classId !== classId || existing.message !== message) throw new Error('Notification key reused for different event data');
    return existing.id;
  }
  const group = rows(state, 'classes').find(row => row.id === classId);
  const event = { id: randomUUID(), type, key, studentId, classId, branchId: group?.branchId ?? null,
    sourceId: metadata.sourceId ?? null, message, createdAt: new Date().toISOString() };
  const ids = new Set(extraIds);
  for (const user of state.users) if (user.status === 'active' && linkedStudents(user).includes(studentId)) ids.add(user.id);
  state.center ??= {};
  state.center.notificationEvents = [...rows(state, 'notificationEvents'), event];
  for (const recipientId of ids) {
    const user = state.users.find(row => row.id === recipientId);
    if (!recipientAllowed(state, event, user)) continue;
    for (const channel of notificationChannels) {
      const delivery = { id: randomUUID(), eventId: event.id, recipientId, channel, revision: 0, attempts: [] };
      state.center.notificationDeliveries = [...rows(state, 'notificationDeliveries'), delivery];
      attemptDelivery(state, event, delivery);
    }
  }
  return event.id;
}
