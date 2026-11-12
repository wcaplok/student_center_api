import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleFinance } from '../src/modules/finance/ledger.mjs';

function fixture() {
  const admin = { id: 'admin', role: 'admin', status: 'active' };
  const manager = { id: 'manager', role: 'manager', status: 'active', branchIds: ['a'] };
  const teacher = { id: 'teacher', role: 'teacher', status: 'active' };
  const parent = { id: 'parent', role: 'parent', studentIds: ['s1'], status: 'active' };
  const otherParent = { id: 'other-parent', role: 'parent', studentIds: ['s2'], status: 'active' };
  const db = { state: { users: [admin, manager, teacher, parent, otherParent], students: [{ id: 's1', fullName: 'One' }, { id: 's2', fullName: 'Two' }],
    center: { classes: [{ id: 'class-a', name: 'A', branchId: 'a', active: true }, { id: 'class-b', name: 'B', branchId: 'b', active: true }],
      enrollments: [{ classId: 'class-a', studentId: 's1', active: true }, { classId: 'class-b', studentId: 's2', active: true }] } }, save() {} };
  const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };
  const call = (path, method = 'GET', input = {}, user = manager) => handleFinance({ db, user, path: '/api/v1/' + path, method, input, fail });
  const input = { classId: 'class-a', studentId: 's1', description: 'November tuition', amount: 1000000, dueDate: '2000-01-01' };
  return { db, call, input, admin, manager, parent, otherParent, teacher };
}
const denied = (fn, status) => assert.throws(fn, error => error.status === status);

test('tuition supports partial payments, idempotent receipts, refunds and auditable adjustments', () => {
  const f = fixture();
  let charge = f.call('charges', 'POST', f.input);
  assert.equal(charge.overdue, true);
  const paymentInput = { chargeId: charge.id, amount: 400000, method: 'bank_transfer', reference: 'BANK-001', requestId: 'pay-1' };
  charge = f.call('payments', 'POST', paymentInput);
  assert.equal(charge.balance, 600000);
  assert.equal(charge.status, 'partial');
  assert.equal(f.call('payments', 'POST', paymentInput).payments.length, 1);
  denied(() => f.call('payments', 'POST', { ...paymentInput, amount: 300000 }), 409);
  denied(() => f.call('payments', 'POST', { ...paymentInput, requestId: 'pay-2' }), 409);
  denied(() => f.call('payments', 'POST', { ...paymentInput, requestId: 'pay-3', reference: 'BANK-003', amount: 700000 }), 409);
  charge = f.call('charges/' + charge.id + '/adjustments', 'POST', { revision: charge.revision, delta: -100000, reason: 'Scholarship' });
  assert.equal(charge.total, 900000);
  assert.equal(charge.balance, 500000);
  denied(() => f.call('charges/' + charge.id + '/adjustments', 'POST', { revision: charge.revision, delta: -600000, reason: 'Too large' }), 409);
  const refundPath = 'payments/' + charge.payments[0].id + '/refunds';
  const refundInput = { amount: 100000, reason: 'Transfer correction', requestId: 'refund-1' };
  charge = f.call(refundPath, 'POST', refundInput);
  assert.equal(charge.paid, 300000);
  assert.equal(charge.balance, 600000);
  assert.equal(f.call(refundPath, 'POST', refundInput).payments[0].refunds.length, 1);
  denied(() => f.call(refundPath, 'POST', { ...refundInput, requestId: 'refund-2', amount: 400000 }), 409);
  charge = f.call('payments', 'POST', { chargeId: charge.id, amount: 600000, method: 'cash', reference: 'CASH-1', requestId: 'pay-cash' });
  assert.equal(charge.status, 'paid');
  assert.equal(charge.overdue, false);
  assert.equal(charge.balance, 0);
  assert.equal(f.call('charges/' + charge.id, 'GET', {}, f.parent).payments.length, 2);
});

test('financial scope blocks unrelated branches, families and unauthorized mutations', () => {
  const f = fixture();
  const charge = f.call('charges', 'POST', f.input);
  const other = f.call('charges', 'POST', { ...f.input, classId: 'class-b', studentId: 's2' }, f.admin);
  assert.equal(f.call('charges').length, 1);
  assert.equal(f.call('charges', 'GET', {}, f.parent).length, 1);
  denied(() => f.call('charges/' + charge.id, 'GET', {}, f.otherParent), 404);
  denied(() => f.call('charges/' + other.id), 404);
  denied(() => f.call('charges', 'GET', {}, f.teacher), 403);
  denied(() => f.call('payments', 'POST', { chargeId: charge.id, amount: 1, method: 'cash', requestId: 'forged' }, f.parent), 403);
  denied(() => f.call('charges', 'POST', { ...f.input, classId: 'class-b', studentId: 's2' }), 403);
  denied(() => f.call('charges', 'POST', { ...f.input, amount: 0.5 }), 400);
  denied(() => f.call('charges', 'POST', { ...f.input, dueDate: '2026-02-30' }), 400);
});

test('charges keep history when edited or voided and require refunds before voiding', () => {
  const f = fixture();
  let charge = f.call('charges', 'POST', f.input);
  charge = f.call('charges/' + charge.id, 'PUT', { revision: 0, description: 'Updated tuition', dueDate: '2030-01-01' });
  assert.equal(f.db.state.center.financeAudit.length, 1);
  denied(() => f.call('charges/' + charge.id, 'PUT', { revision: 0, description: 'Stale', dueDate: '2030-01-01' }), 409);
  charge = f.call('payments', 'POST', { chargeId: charge.id, amount: 1000000, method: 'cash', requestId: 'pay' });
  denied(() => f.call('charges/' + charge.id + '/void', 'POST', { revision: charge.revision, reason: 'Cancel course' }), 409);
  charge = f.call('payments/' + charge.payments[0].id + '/refunds', 'POST', { amount: 1000000, reason: 'Course cancelled', requestId: 'refund' });
  charge = f.call('charges/' + charge.id + '/void', 'POST', { revision: charge.revision, reason: 'Course cancelled' });
  assert.equal(charge.status, 'void');
  assert.equal(charge.balance, 0);
  assert.equal(charge.payments[0].amount, 1000000);
  assert.equal(charge.payments[0].refunds[0].amount, 1000000);
  denied(() => f.call('payments', 'POST', { chargeId: charge.id, amount: 1, method: 'cash', requestId: 'after-void' }), 409);
});
