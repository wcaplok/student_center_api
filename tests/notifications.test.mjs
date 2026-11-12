import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notifyFamily, defaultEvents } from '../src/modules/notifications/service.mjs';
import { handleNotifications } from '../src/modules/notifications/notifications.mjs';
import { save } from '../src/shared/state.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const denied = (fn, status) => assert.throws(fn, error => error.status === status);
function fixture() {
  const admin = { id: 'admin', role: 'admin', status: 'active' };
  const manager = { id: 'manager', role: 'manager', status: 'active', branchIds: ['one'] };
  const parent = { id: 'parent', role: 'parent', status: 'active', studentIds: ['s1'] };
  const student = { id: 'student', role: 'student', status: 'active', studentId: 's1' };
  const teacher = { id: 'teacher', role: 'teacher', status: 'active' };
  const outsider = { id: 'outsider', role: 'teacher', status: 'active' };
  const db = { state: { users: [admin, manager, parent, student, teacher, outsider], students: [{ id: 's1', fullName: 'One' }],
    center: { branches: [{ id: 'one', name: 'One', active: true }, { id: 'two', name: 'Two', active: true }],
      classes: [{ id: 'a', name: 'A', branchId: 'one', teacherId: 'teacher', active: true }] } }, save() {} };
  const call = (suffix = '', method = 'GET', input = {}, user = admin, query = '') =>
    handleNotifications({ db, user, path: '/api/v1/notifications' + suffix, method, input, query: new URLSearchParams(query), fail });
  const emit = (key = 'fee-1', type = 'finance', extra = []) =>
    save(db, () => notifyFamily(db.state, 's1', 'Record updated', extra, { type, classId: 'a', sourceId: 'record', key }));
  const setPolicy = (events, branchId = null, user = admin) => {
    const previous = call('/settings', 'GET', {}, user, branchId ? 'branchId=' + branchId : '');
    return call('/settings', 'PUT', { ...previous, branchId, events, reason: 'Test policy' }, user);
  };
  const logs = (query = '', user = admin) => call('/deliveries', 'GET', {}, user, query).list;
  return { db, call, emit, setPolicy, logs, admin, manager, parent, student, teacher, outsider };
}
test('events deduplicate by stable source key and create one inbox record per authorized recipient; disabled channels are auditable', () => {
  const f = fixture();
  const id = f.emit('leave-1', 'leave', ['teacher','outsider']);
  assert.equal(f.emit('leave-1', 'leave', ['teacher']).valueOf(), id);
  assert.equal(f.db.state.center.notificationEvents.length, 1);
  assert.equal(f.db.state.center.notifications.length, 3);
  assert.equal(f.logs().length, 9);
  assert.equal(f.logs('channel=in_app&status=delivered').length, 3);
  assert.equal(f.call('', 'GET', {}, f.outsider).length, 0);
  assert.equal(f.logs('', f.teacher).length, 3);
  assert.equal(f.logs('', f.parent).length, 3);
  assert.equal(f.logs('', f.teacher).every(row => row.recipientId === f.teacher.id && !row.canRetry), true);
  const other = f.logs('channel=in_app')[0];
  denied(() => f.call('/' + other.notificationId + '/read', 'POST', {}, f.outsider), 404);
});
test('branch overrides and center defaults enforce management scope, optimistic versions and inherited-policy staleness', () => {
  const f = fixture();
  denied(() => f.call('/settings', 'GET', {}, f.manager), 403);
  denied(() => f.call('/settings', 'GET', {}, f.manager, 'branchId=two'), 404);
  denied(() => f.call('/settings', 'GET', {}, f.parent, 'branchId=one'), 403);
  const stale = f.call('/settings', 'GET', {}, f.manager, 'branchId=one');
  const center = defaultEvents(); center.finance.in_app = false;
  f.setPolicy(center);
  denied(() => f.call('/settings', 'PUT', { ...stale, branchId: 'one', reason: 'Stale center defaults' }, f.manager), 409);
  const branch = f.setPolicy(defaultEvents(), 'one', f.manager);
  assert.equal(branch.inherited, false); assert.equal(branch.history.length, 1);
  denied(() => f.call('/settings', 'PUT', { ...branch, revision: 0, reason: 'Stale' }, f.manager), 409);
  f.emit();
  assert.equal(f.logs('status=delivered&channel=in_app').length, 2);
  assert.equal(f.logs('', { ...f.manager, branchIds: ['two'] }).length, 0);
});
test('personal preferences only update the signed-in account and suppression can be safely retried after policy review', () => {
  const f = fixture();
  let prefs = f.call('/preferences', 'GET', {}, f.parent);
  prefs.events.finance.in_app = false;
  f.call('/preferences', 'PUT', prefs, f.parent);
  denied(() => f.call('/preferences', 'PUT', { ...prefs, userId: 'student', revision: 1 }, f.parent), 403);
  denied(() => f.call('/preferences', 'PUT', prefs, f.parent), 409);
  f.emit();
  assert.equal(f.call('', 'GET', {}, f.parent).length, 0);
  const delivery = f.logs('status=suppressed&channel=in_app')[0];
  prefs = f.call('/preferences', 'GET', {}, f.parent); prefs.events.finance.in_app = true;
  f.call('/preferences', 'PUT', prefs, f.parent);
  const input = { revision: delivery.revision, requestId: 'retry-1', reason: 'Parent opted in' };
  const retried = f.call('/deliveries/' + delivery.id + '/retry', 'POST', input, f.manager);
  assert.equal(retried.status, 'delivered'); assert.equal(retried.attempts.length, 2);
  assert.equal(f.call('/deliveries/' + delivery.id + '/retry', 'POST', input, f.manager).attempts.length, 2);
  assert.equal(f.call('', 'GET', {}, f.parent).length, 1);
  denied(() => f.call('/deliveries/' + delivery.id + '/retry', 'POST', { ...input, requestId: 'other', revision: retried.revision }, f.manager), 409);
});
test('unconfigured external channels are blocked, never delivered, and retry observes current preferences and the attempt limit', () => {
  const f = fixture(), events = defaultEvents(); events.finance.zalo = true;
  f.setPolicy(events);
  f.emit();
  let row = f.logs('channel=zalo&status=blocked')[0];
  assert.equal(f.db.state.center.notifications.length, 2);
  for (let index = 0; index < 9; index++) row = f.call('/deliveries/' + row.id + '/retry', 'POST',
    { revision: row.revision, requestId: 'retry-' + index, reason: 'Check connection' });
  assert.equal(row.status, 'blocked'); assert.equal(row.attempts.length, 10); assert.equal(row.canRetry, false);
  denied(() => f.call('/deliveries/' + row.id + '/retry', 'POST', { revision: row.revision, requestId: 'limit', reason: 'Try' }), 409);
  assert.equal(f.db.state.center.notifications.length, 2);
  assert.equal(f.logs('channel=zalo&status=delivered').length, 0);
});
test('revoked child/class/branch access hides inbox and history and blocks retries even when old IDs are supplied', () => {
  const f = fixture(); f.emit('leave','leave',['teacher']);
  const own = f.call('', 'GET', {}, f.parent)[0];
  const delivery = f.logs('channel=zalo').find(row => row.recipientId === f.parent.id);
  f.parent.studentIds = [];
  assert.equal(f.call('', 'GET', {}, f.parent).length, 0);
  assert.equal(f.logs('', f.parent).length, 0);
  denied(() => f.call('/' + own.id + '/read', 'POST', {}, f.parent), 404);
  denied(() => f.call('/deliveries/' + delivery.id + '/retry', 'POST', { revision: delivery.revision, requestId: 'parent', reason: 'Forged' }, f.parent), 404);
  const blocked = f.call('/deliveries/' + delivery.id + '/retry', 'POST', { revision: delivery.revision, requestId: 'scope', reason: 'Access check' }, f.manager);
  assert.equal(blocked.status, 'blocked');
  f.db.state.center.classes[0].teacherId = 'outsider';
  assert.equal(f.call('', 'GET', {}, f.teacher).length, 0);
  f.manager.branchIds = [];
  assert.equal(f.logs('', f.manager).length, 0);
  denied(() => f.call('/deliveries/' + delivery.id + '/retry', 'POST', { revision: blocked.revision, requestId: 'manager', reason: 'Old branch' }, f.manager), 404);
});
test('mark-all-read affects only the owner, settings validate the catalog, and failed persistence rolls back event/inbox/log writes', () => {
  const f = fixture(); f.emit();
  f.call('/read-all', 'POST', {}, f.parent);
  assert.equal(f.call('', 'GET', {}, f.parent).every(row => !!row.readAt), true);
  assert.equal(f.call('', 'GET', {}, f.student).every(row => !row.readAt), true);
  denied(() => f.call('/preferences', 'PUT', { revision: 0, events: { unknown: {} } }, f.parent), 400);
  const before = structuredClone(f.db.state.center);
  f.db.save = () => { throw Error('Write failed'); };
  assert.throws(() => f.emit('another'), /Write failed/);
  assert.deepEqual(f.db.state.center, before);
});
