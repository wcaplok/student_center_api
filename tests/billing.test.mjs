import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleBilling } from '../src/modules/finance/billing.mjs';
import { handleFinance } from '../src/modules/finance/ledger.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const denied = (fn, status) => assert.throws(fn, error => error.status === status);
function fixture() {
  const admin = { id: 'admin', role: 'admin' }, manager = { id: 'manager', role: 'manager', branchIds: ['one'] };
  const db = { state: { users: [], students: ['s1','s2','s3','s4','s5'].map(id => ({ id, fullName: id })), center: {
    classes: [{ id: 'a', name: 'A', branchId: 'one', active: true }, { id: 'b', branchId: 'two', active: true }],
    enrollments: [
      { id: 'e1', classId: 'a', studentId: 's1', active: true },
      { id: 'e2', classId: 'a', studentId: 's2', active: true, lifecycle: [{ type: 'pause', effectiveDate: '2030-01-01', resumeDate: '2030-01-15' }] },
      { id: 'e3', classId: 'a', studentId: 's3', active: true, lifecycle: [{ type: 'withdraw', effectiveDate: '2030-01-15' }] },
      { id: 'e4', classId: 'a', studentId: 's4', active: true, joinedAt: '2030-01-15T09:00:00+07:00' },
      { id: 'e5', classId: 'a', studentId: 's5', active: false },
    ],
    sessions: [
      { id: 'before', classId: 'a', active: true, startsAt: '2030-01-01T10:00:00+07:00' },
      { id: 'return', classId: 'a', active: true, startsAt: '2030-01-15T10:00:00+07:00' },
      { id: 'end', classId: 'a', active: true, startsAt: '2030-01-31T16:00:00Z' },
      { id: 'next', classId: 'a', active: true, startsAt: '2030-01-31T18:00:00Z' },
      { id: 'cancelled', classId: 'a', active: false, startsAt: '2030-01-10T10:00:00+07:00' },
      { id: 'other', classId: 'b', active: true, startsAt: '2030-01-10T10:00:00+07:00' },
    ] } }, save() {} };
  const call = (path, method = 'GET', input = {}, user = manager) => handleBilling({ db, user, path: '/api/v1/' + path, method, input, fail });
  const finance = (path, method = 'GET', input = {}, user = manager) => handleFinance({ db, user, path: '/api/v1/' + path, method, input, fail });
  const plan = call('billing-plans', 'POST', { classId: 'a', name: 'Monthly', mode: 'per_session', rate: 100000 });
  const params = { planId: plan.id, periodStart: '2030-01-01', periodEnd: '2030-01-31', dueDate: '2030-02-05' };
  const preview = input => call('billing/preview', 'POST', { ...params, ...input });
  const confirm = (p, requestId = 'request-1', extra = {}) => call('billing/confirm', 'POST',
    { ...params, discounts: p.discounts, fingerprint: p.fingerprint, reviewed: true, requestId, ...extra });
  return { db, call, finance, plan, params, preview, confirm, admin, manager };
}
test('scheduled billing follows center dates, admission, approved pauses/withdrawals and counts each student only once', () => {
  const f = fixture();
  f.db.state.center.enrollments.push({ ...f.db.state.center.enrollments[0], id: 'duplicate-enrollment' });
  const p = f.preview();
  assert.equal(p.items.length, 5);
  assert.deepEqual(p.items.map(row => [row.studentId, row.units]), [['s1',3],['s2',2],['s3',1],['s4',2],['s5',0]]);
  assert.equal(p.total, 800000);
  assert.equal(p.items.find(row => row.studentId === 's5').status, 'ineligible');
  assert.equal(f.db.state.center.charges, undefined);
  assert.equal(f.db.state.center.billingRuns, undefined);
});

test('fixed period is a first-day participation snapshot without proration; discounts and full waivers have recorded reasons and coverage', () => {
  const f = fixture();
  const fixed = f.call('billing-plans', 'POST', { classId: 'a', name: 'Flat', mode: 'fixed_period', rate: 1000000 });
  let p = f.preview({ planId: fixed.id, discounts: [{ studentId: 's1', amount: 1000000, reason: 'Scholarship' }] });
  assert.equal(p.chargeCount, 1); assert.equal(p.waivedCount, 1);
  assert.equal(p.items.find(row => row.studentId === 's2').status, 'ineligible');
  assert.equal(p.items.find(row => row.studentId === 's4').status, 'ineligible');
  const result = f.confirm(p, 'waivers', { planId: fixed.id });
  assert.equal(result.total, 1000000);
  assert.equal(result.items.find(row => row.studentId === 's1').status, 'waived');
  assert.equal(f.db.state.center.charges.length, 1);
  p = f.preview();
  assert.equal(p.items.find(row => row.studentId === 's1').status, 'duplicate');
  assert.equal(p.items.find(row => row.studentId === 's3').status, 'duplicate');
});

test('confirm is atomic and idempotent; duplicate plans, overlapping periods and voided charges cannot bill again', () => {
  const f = fixture(), p = f.preview();
  denied(() => f.confirm(p, 'needs-review', { reviewed: false }), 400);
  const result = f.confirm(p);
  assert.equal(result.chargeIds.length, 4);
  assert.equal(f.confirm(p).id, result.id);
  assert.equal(f.db.state.center.charges.length, 4);
  denied(() => f.confirm(p, 'request-1', { dueDate: '2030-02-06' }), 409);
  denied(() => f.confirm(p, 'another-actor-or-request'), 409);
  const alternate = f.call('billing-plans', 'POST', { classId: 'a', name: 'Other', mode: 'fixed_period', rate: 9 });
  const overlapping = f.preview({ planId: alternate.id, periodStart: '2030-01-20', periodEnd: '2030-02-10' });
  assert.equal(overlapping.chargeCount, 0);
  const charge = f.finance('charges/' + result.chargeIds[0]);
  f.finance('charges/' + charge.id + '/void', 'POST', { revision: charge.revision, reason: 'Correction' });
  assert.equal(f.preview().items.find(row => row.studentId === charge.studentId).status, 'duplicate');
  assert.equal(f.db.state.center.billingRuns.length, 1);
  const parent = { role: 'parent', studentIds: [charge.studentId] };
  assert.equal(f.finance('charges', 'GET', {}, parent).every(row => row.studentId === charge.studentId), true);
});

test('changed plans, participants and schedules invalidate confirmation; historical charges do not change with plan edits', () => {
  const f = fixture(), p = f.preview();
  f.db.state.center.sessions.push({ id: 'new', classId: 'a', active: true, startsAt: '2030-01-20T10:00:00+07:00' });
  denied(() => f.confirm(p), 409);
  assert.equal(f.db.state.center.charges, undefined);
  const fresh = f.preview();
  f.call('billing-plans/' + f.plan.id, 'PUT', { classId: 'a', name: 'Changed', mode: 'per_session', rate: 200000, revision: f.plan.revision });
  denied(() => f.confirm(fresh), 409);
  const result = f.confirm(f.preview());
  const before = structuredClone(f.db.state.center.charges);
  f.call('billing-plans/' + f.plan.id, 'PUT', { classId: 'a', name: 'Future rate', mode: 'fixed_period', rate: 99, revision: 2 });
  assert.deepEqual(f.db.state.center.charges, before);
  f.call('billing-plans/' + f.plan.id + '/archive', 'POST', { revision: 3, reason: 'Old plan' });
  assert.equal(f.confirm({ ...result }, 'request-1').id, result.id);
  denied(() => f.preview(), 409);
});

test('billing rejects cross-branch and family writes, invalid periods/rates/discounts, and preserves rollback on storage failure', () => {
  const f = fixture();
  const other = f.call('billing-plans', 'POST', { classId: 'b', name: 'Other', mode: 'fixed_period', rate: 1 }, f.admin);
  assert.equal(f.call('billing-plans').length, 1);
  denied(() => f.call('billing/preview', 'POST', { ...f.params, planId: other.id }), 404);
  denied(() => f.call('billing-plans/' + other.id, 'PUT', { ...other, name: 'Forged' }), 404);
  for (const role of ['parent','student','teacher','assistant']) {
    denied(() => f.call('billing-plans', 'GET', {}, { role }), 403);
    denied(() => f.call('billing/runs', 'GET', {}, { role }), 403);
    denied(() => f.call('billing/confirm', 'POST', {}, { role }), 403);
  }
  for (const change of [{ periodStart: '2030-02-30' }, { periodEnd: '2029-12-31' }, { periodEnd: '2032-01-01' },
    { discounts: [{ studentId: 's1', amount: 1, reason: '' }] }, { discounts: [{ studentId: 's1', amount: 300001, reason: 'Too much' }] },
    { discounts: [{ studentId: 'unknown', amount: 1, reason: 'Other class' }] },
    { discounts: [{ studentId: 's1', amount: 1, reason: 'a' }, { studentId: 's1', amount: 1, reason: 'b' }] }]) {
    denied(() => f.preview(change), 400);
  }
  denied(() => f.call('billing-plans', 'POST', { classId: 'a', name: 'Bad', mode: 'per_session', rate: 0.5 }), 400);
  const p = f.preview();
  f.db.save = () => { throw Error('Storage unavailable'); };
  assert.throws(() => f.confirm(p), /Storage unavailable/);
  assert.equal(f.db.state.center.charges, undefined);
  assert.equal(f.db.state.center.billingRuns, undefined);
});

test('existing manual charges are flagged for review without silently treating them as automated coverage', () => {
  const f = fixture();
  f.finance('charges', 'POST', { classId: 'a', studentId: 's1', amount: 100, description: 'Manual', dueDate: '2030-01-20' });
  const p = f.preview();
  assert.equal(p.items[0].manualChargeIds.length, 1);
  assert.equal(p.items[0].status, 'ready');
  f.finance('charges', 'POST', { classId: 'a', studentId: 's1', amount: 100, description: 'Another manual', dueDate: '2030-01-25' });
  denied(() => f.confirm(p), 409);
});
