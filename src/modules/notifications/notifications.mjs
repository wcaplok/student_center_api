import {deliveryPagination} from './pagination.mjs';
import { randomUUID } from 'node:crypto';
import { rows, save } from '../../shared/state.mjs';
import { textValue } from '../../shared/validation.mjs';
import { classAccess } from '../access/policy.mjs';
import { notificationTypes, notificationChannels, capabilities, defaultEvents, defaultPreferences,
  policyFor, recipientAllowed, notificationVisible, attemptDelivery } from './service.mjs';

export function handleNotifications({ db, user, path, method, input = {}, query = new URLSearchParams(), fail }) {
  const state = db.state;
  const staff = ['admin', 'manager'].includes(user.role);
  const branches = rows(state, 'branches').filter(row => user.role === 'admin' || user.role === 'manager' && (user.branchIds ?? []).includes(row.id));
  const eventById = id => rows(state, 'notificationEvents').find(row => row.id === id);
  const canManageEvent = event => !!event && staff && (user.role === 'admin' || !!event.branchId &&
    (user.branchIds ?? []).includes(event.branchId) && classAccess(user, rows(state, 'classes').find(row => row.id === event.classId), state));
  const visibleDelivery = row => {
    const event = eventById(row.eventId);
    return !!event && (canManageEvent(event) || row.recipientId === user.id && recipientAllowed(state, event, user));
  };
  const viewDelivery = row => {
    const event = eventById(row.eventId);
    const { key, ...eventView } = event;
    return { ...row, event: eventView,
      studentName: state.students.find(student => student.id === event.studentId)?.fullName ?? event.studentId,
      recipientName: state.users.find(account => account.id === row.recipientId)?.username ?? row.recipientId,
      className: rows(state, 'classes').find(group => group.id === event.classId)?.name ?? '',
      canRetry: canManageEvent(event) && row.status !== 'delivered' && row.attempts.length < 10 };
  };
  const validateEvents = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== notificationTypes.length) fail(400, 'Supply all supported notification event settings');
    return Object.fromEntries(notificationTypes.map(type => {
      const channels = value[type];
      if (!channels || Object.keys(channels).length !== notificationChannels.length ||
          notificationChannels.some(channel => typeof channels[channel] !== 'boolean')) fail(400, 'Use boolean values for supported notification channels');
      return [type, Object.fromEntries(notificationChannels.map(channel => [channel, channels[channel]]))];
    }));
  };
  const scope = branchId => {
    if (!staff) fail(403, 'Only Admin and branch managers configure delivery policies');
    if (branchId) { if (!branches.some(row => row.id === branchId)) fail(404, 'Branch not found'); return 'branch'; }
    if (user.role !== 'admin') fail(403, 'Only Admin configures center-wide delivery policy');
    return 'center';
  };
  const configView = branchId => {
    const kind = scope(branchId);
    const record = rows(state, 'notificationPolicies').find(row => row.scope === kind && (row.branchId ?? null) === (branchId ?? null));
    const center = rows(state, 'notificationPolicies').find(row => row.scope === 'center');
    return { scope: kind, branchId: branchId ?? null, revision: record?.revision ?? 0, baseRevision: center?.revision ?? 0,
      inherited: !record, events: record?.events ?? policyFor(state, branchId), capabilities,
      history: rows(state, 'notificationPolicyAudit').filter(row => row.scope === kind && (row.branchId ?? null) === (branchId ?? null)).slice(-20).reverse() };
  };
  if (path === '/api/v1/notifications/options' && method === 'GET') return {
    types: notificationTypes, channels: notificationChannels, capabilities, canManage: staff,
    scopes: [...(user.role === 'admin' ? [{ id: '', name: 'Center defaults' }] : []), ...branches.map(row => ({ id: row.id, name: row.name }))] };
  if (path === '/api/v1/notifications/preferences') {
    const preferences = rows(state, 'notificationPreferences').find(row => row.userId === user.id);
    if (method === 'GET') return { revision: preferences?.revision ?? 0, events: preferences?.events ?? defaultPreferences(), capabilities };
    if (method === 'PUT') {
      if (input.userId && input.userId !== user.id) fail(403, 'Only your own preferences can be changed');
      if (input.revision !== (preferences?.revision ?? 0)) fail(409, 'Preferences changed. Reload before saving');
      const events = validateEvents(input.events);
      return save(db, () => {
        const record = { userId: user.id, revision: (preferences?.revision ?? 0) + 1, events, updatedAt: new Date().toISOString() };
        state.center = { ...state.center, notificationPreferences: [...rows(state, 'notificationPreferences').filter(row => row.userId !== user.id), record] };
        return record;
      });
    }
  }
  if (path === '/api/v1/notifications/settings') {
    const branchId = method === 'GET' ? query.get('branchId') || null : input.branchId || null;
    const before = configView(branchId);
    if (method === 'GET') return before;
    if (method === 'PUT') {
      if (input.revision !== before.revision || branchId && before.inherited && input.baseRevision !== before.baseRevision) fail(409, 'Policy changed. Reload before saving');
      const events = validateEvents(input.events), reason = textValue(input.reason, 'policy change reason', 500, fail);
      return save(db, () => {
        const record = { scope: before.scope, branchId, events, revision: before.revision + 1, updatedAt: new Date().toISOString(), updatedBy: user.id };
        state.center = { ...state.center, notificationPolicies: [...rows(state, 'notificationPolicies').filter(row =>
          !(row.scope === record.scope && (row.branchId ?? null) === branchId)), record] };
        state.center.notificationPolicyAudit = [...rows(state, 'notificationPolicyAudit'), { id: randomUUID(), scope: before.scope, branchId,
          changedBy: user.id, at: record.updatedAt, reason, before: { revision: before.revision, events: before.events },
          after: { revision: record.revision, events } }];
        return configView(branchId);
      });
    }
  }
  if (path === '/api/v1/notifications/deliveries' && method === 'GET') {
    const sqlPage = db.deliveryPage;
    if (sqlPage) return {list: rows(state,'notificationDeliveries').filter(visibleDelivery).map(viewDelivery), ...sqlPage};
    const filtered = rows(state, 'notificationDeliveries').filter(row => visibleDelivery(row) &&
      (!query.get('status') || row.status === query.get('status')) && (!query.get('channel') || row.channel === query.get('channel')) &&
      (!query.get('type') || eventById(row.eventId).type === query.get('type'))).slice().reverse();
    const {current,pageSize} = deliveryPagination(query);
    return { list: filtered.slice((current - 1) * pageSize, current * pageSize).map(viewDelivery), total: filtered.length, current, pageSize };
  }
  const retry = path.match(/^\/api\/v1\/notifications\/deliveries\/([^/]+)\/retry$/);
  if (retry && method === 'POST') {
    const delivery = rows(state, 'notificationDeliveries').find(row => row.id === retry[1]);
    const event = delivery && eventById(delivery.eventId);
    if (!delivery || !canManageEvent(event)) fail(404, 'Delivery not found');
    const requestId = textValue(input.requestId, 'retry request ID', 100, fail), reason = textValue(input.reason, 'retry reason', 500, fail);
    const previous = delivery.attempts.find(row => row.requestId === requestId && row.by === user.id);
    if (previous) {
      if (previous.operatorReason !== reason) fail(409, 'Retry request ID was used with another reason');
      return viewDelivery(delivery);
    }
    if (input.revision !== delivery.revision) fail(409, 'Delivery changed. Reload');
    if (delivery.status === 'delivered' || delivery.attempts.length >= 10) fail(409, 'Delivery cannot be retried');
    return save(db, () => { attemptDelivery(state, event, delivery, { requestId, by: user.id, operatorReason: reason }); return viewDelivery(delivery); });
  }
  if (path === '/api/v1/notifications' && method === 'GET') return rows(state, 'notifications')
    .filter(row => notificationVisible(state, row, user)).slice().reverse();
  if (path === '/api/v1/notifications/read-all' && method === 'POST') return save(db, () => {
    const at = new Date().toISOString();
    for (const row of rows(state, 'notifications')) if (notificationVisible(state, row, user)) row.readAt ??= at;
    return null;
  });
  const readMatch = path.match(/^\/api\/v1\/notifications\/([^/]+)\/read$/);
  if (readMatch && method === 'POST') {
    const notification = rows(state, 'notifications').find(row => row.id === readMatch[1] && notificationVisible(state, row, user));
    if (!notification) fail(404, 'Notification not found');
    return save(db, () => { notification.readAt ??= new Date().toISOString(); return notification; });
  }
  fail(405, 'Method not allowed');
}
