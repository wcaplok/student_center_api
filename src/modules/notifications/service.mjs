import { randomUUID } from 'node:crypto';
import { rows } from '../../shared/state.mjs';
import { linkedStudents } from '../access/policy.mjs';

export function notifyFamily(state, studentId, message, extraIds = []) {
  const recipientIds = new Set(extraIds);
  for (const account of state.users) {
    if (account.status === 'active' && linkedStudents(account).includes(studentId)) recipientIds.add(account.id);
  }
  state.center ??= {};
  state.center.notifications = [...rows(state, 'notifications'), ...[...recipientIds].map(recipientId => ({
    id: randomUUID(), recipientId, message, createdAt: new Date().toISOString(), readAt: null,
  }))];
}
