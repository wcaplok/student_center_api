import { rows, save } from '../../shared/state.mjs';

export function handleNotifications({ db, user, path, method, fail }) {
  const state = db.state;
  if (path === '/api/v1/notifications' && method === 'GET') return rows(state, 'notifications').filter(row => row.recipientId === user.id).slice().reverse();
  const readMatch = path.match(/^\/api\/v1\/notifications\/([^/]+)\/read$/);
  if (readMatch && method === 'POST') {
    const notification = rows(state, 'notifications').find(row => row.id === readMatch[1] && row.recipientId === user.id);
    if (!notification) fail(404, 'Notification not found');
    return save(db, () => { notification.readAt ??= new Date().toISOString(); return notification; });
  }
  fail(405, 'Method not allowed');
}
