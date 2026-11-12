import { randomUUID } from 'node:crypto';
import { rows, save } from '../../shared/state.mjs';
import { textValue } from '../../shared/validation.mjs';
import { classForRecord, ownsStudent, classAccess } from '../access/policy.mjs';
import { notifyFamily } from '../notifications/service.mjs';

export function handleFinance({ db, user, path, method, input, fail }) {
  const state = db.state;
  const dateParts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const today = ['year', 'month', 'day'].map(type => dateParts.find(part => part.type === type).value).join('-');
  const staff = ['admin', 'manager'].includes(user.role);
  if (!staff && !['student', 'parent'].includes(user.role)) fail(403, 'Financial records are restricted');
  const access = charge => !!charge && (staff ? classAccess(user, classForRecord(state, charge), state) : ownsStudent(user, charge.studentId));
  const amount = (value, signed = false) => {
    if (!Number.isSafeInteger(value) || Math.abs(value) > 1000000000 || (signed ? value === 0 : value <= 0)) fail(400, 'Use a whole VND amount between 1 and 1,000,000,000');
    return value;
  };
  const dueDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail(400, 'Invalid due date');
    return value;
  };
  const paymentsFor = id => rows(state, 'payments').filter(row => row.chargeId === id);
  const refundsFor = id => rows(state, 'refunds').filter(row => row.paymentId === id);
  const adjustmentsFor = id => rows(state, 'chargeAdjustments').filter(row => row.chargeId === id);
  const view = charge => {
    const payments = paymentsFor(charge.id);
    const total = charge.amount + adjustmentsFor(charge.id).reduce((sum, row) => sum + row.delta, 0);
    const received = payments.reduce((sum, row) => sum + row.amount, 0);
    const refunded = payments.reduce((sum, row) => sum + refundsFor(row.id).reduce((sum, row) => sum + row.amount, 0), 0);
    const paid = received - refunded;
    const balance = charge.voidedAt ? 0 : total - paid;
    const overdue = balance > 0 && charge.dueDate < today;
    return { ...charge, studentName: state.students.find(row => row.id === charge.studentId)?.fullName ?? charge.studentId,
      className: classForRecord(state, charge)?.name, currency: 'VND', total, received, refunded, paid, balance, overdue,
      status: charge.voidedAt ? 'void' : balance === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid', canManage: staff };
  };
  const detail = charge => ({ ...view(charge),
    payments: paymentsFor(charge.id).map(({ requestId, ...payment }) => ({ ...payment,
      refunds: refundsFor(payment.id).map(({ requestId, ...refund }) => refund) })),
    adjustments: adjustmentsFor(charge.id),
  });
  const findCharge = id => {
    const row = rows(state, 'charges').find(row => row.id === id);
    if (!access(row)) fail(404, 'Charge not found');
    return row;
  };
  const writableCharge = id => {
    const row = findCharge(id);
    if (!staff) fail(403, 'Only Admin and branch managers can record transactions');
    if (row.voidedAt) fail(409, 'Charge has been voided');
    return row;
  };
  if (path === '/api/v1/charges' && method === 'GET') return rows(state, 'charges').filter(access).map(view);
  if (path === '/api/v1/charges' && method === 'POST') {
    if (!staff || !classForRecord(state, input)?.active || !classAccess(user, classForRecord(state, input), state)) fail(403, 'Class is outside your financial scope');
    if (!rows(state, 'enrollments').some(row => row.classId === input.classId && row.studentId === input.studentId && row.active)) fail(400, 'Choose a student enrolled in this class');
    const row = { id: randomUUID(), classId: input.classId, studentId: input.studentId, amount: amount(input.amount),
      description: textValue(input.description, 'description', 300, fail), dueDate: dueDate(input.dueDate),
      createdAt: new Date().toISOString(), createdBy: user.id, revision: 0, voidedAt: null };
    return save(db, () => {
      state.center = { ...state.center, charges: [...rows(state, 'charges'), row] };
      notifyFamily(state, row.studentId, 'A new tuition charge is available.', [], { type: 'finance', classId: row.classId, sourceId: row.id, key: row.id + ':created' });
      return detail(row);
    });
  }
  const chargeMatch = path.match(/^\/api\/v1\/charges\/([^/]+)(?:\/(adjustments|void))?$/);
  if (chargeMatch) {
    const row = findCharge(chargeMatch[1]);
    if (!chargeMatch[2] && method === 'GET') return detail(row);
    writableCharge(row.id);
    if (input.revision !== row.revision) fail(409, 'Charge changed. Reload before saving');
    if (!chargeMatch[2] && method === 'PUT') {
      const description = textValue(input.description, 'description', 300, fail), due = dueDate(input.dueDate);
      return save(db, () => {
        state.center.financeAudit ??= [];
        state.center.financeAudit.push({ id: randomUUID(), chargeId: row.id, changedBy: user.id, at: new Date().toISOString(),
          before: { description: row.description, dueDate: row.dueDate }, after: { description, dueDate: due } });
        Object.assign(row, { description, dueDate: due, revision: row.revision + 1 });
        return detail(row);
      });
    }
    if (chargeMatch[2] === 'adjustments' && method === 'POST') {
      const delta = amount(input.delta, true), reason = textValue(input.reason, 'adjustment reason', 1000, fail);
      const current = view(row);
      if (current.total + delta < current.paid || current.total + delta < 0 || current.total + delta > 1000000000) fail(409, 'Adjusted total must cover net payments. Refund first if needed');
      return save(db, () => {
        state.center.chargeAdjustments = [...rows(state, 'chargeAdjustments'), { id: randomUUID(), chargeId: row.id, delta, reason, recordedBy: user.id, recordedAt: new Date().toISOString() }];
        row.revision++;
        notifyFamily(state, row.studentId, 'A tuition charge has been adjusted.', [], { type: 'finance', classId: row.classId, sourceId: row.id, key: row.id + ':adjusted:' + row.revision });
        return detail(row);
      });
    }
    if (chargeMatch[2] === 'void' && method === 'POST') {
      const reason = textValue(input.reason, 'void reason', 1000, fail);
      if (view(row).paid !== 0) fail(409, 'Refund net payments before voiding');
      return save(db, () => {
        Object.assign(row, { voidedAt: new Date().toISOString(), voidReason: reason, voidedBy: user.id, revision: row.revision + 1 });
        notifyFamily(state, row.studentId, 'A tuition charge has been voided.', [], { type: 'finance', classId: row.classId, sourceId: row.id, key: row.id + ':voided:' + row.revision });
        return detail(row);
      });
    }
    fail(405, 'Method not allowed');
  }
  if (path === '/api/v1/payments' && method === 'POST') {
    if (!staff) fail(403, 'Only Admin and branch managers can confirm payments');
    const charge = writableCharge(input.chargeId);
    const requestId = textValue(input.requestId, 'transaction request ID', 100, fail);
    const reference = textValue(input.reference, 'payment reference', 200, fail, true);
    if (!['cash', 'bank_transfer'].includes(input.method)) fail(400, 'Select cash or bank transfer');
    const value = amount(input.amount);
    const existing = rows(state, 'payments').find(row => row.requestId === requestId && row.recordedBy === user.id);
    if (existing) {
      if (existing.chargeId !== charge.id || existing.amount !== value || existing.method !== input.method || existing.reference !== reference) fail(409, 'Request ID was already used for another transaction');
      return detail(charge);
    }
    if (value > view(charge).balance) fail(409, 'Payment exceeds the outstanding balance');
    if (input.method === 'bank_transfer' && reference &&
        rows(state, 'payments').some(row => row.method === 'bank_transfer' && row.reference === reference)) fail(409, 'Bank transfer reference has already been recorded');
    return save(db, () => {
      state.center.payments = [...rows(state, 'payments'), { id: randomUUID(), chargeId: charge.id, amount: value,
        method: input.method, reference, requestId, recordedBy: user.id, recordedAt: new Date().toISOString() }];
      charge.revision++;
      notifyFamily(state, charge.studentId, 'A tuition payment has been confirmed.', [], { type: 'finance', classId: charge.classId, sourceId: charge.id, key: charge.id + ':payment:' + user.id + ':' + requestId });
      return detail(charge);
    });
  }
  const refundMatch = path.match(/^\/api\/v1\/payments\/([^/]+)\/refunds$/);
  if (refundMatch && method === 'POST') {
    if (!staff) fail(403, 'Only Admin and branch managers can record refunds');
    const payment = rows(state, 'payments').find(row => row.id === refundMatch[1]);
    if (!payment) fail(404, 'Payment not found');
    const charge = writableCharge(payment.chargeId);
    const requestId = textValue(input.requestId, 'refund request ID', 100, fail);
    const value = amount(input.amount), reason = textValue(input.reason, 'refund reason', 1000, fail);
    const existing = rows(state, 'refunds').find(row => row.requestId === requestId && row.recordedBy === user.id);
    if (existing) {
      if (existing.paymentId !== payment.id || existing.amount !== value || existing.reason !== reason) fail(409, 'Request ID was already used for another refund');
      return detail(charge);
    }
    if (value > payment.amount - refundsFor(payment.id).reduce((sum, row) => sum + row.amount, 0)) fail(409, 'Refund exceeds this payment');
    return save(db, () => {
      state.center.refunds = [...rows(state, 'refunds'), { id: randomUUID(), paymentId: payment.id, amount: value, reason,
        requestId, recordedBy: user.id, recordedAt: new Date().toISOString() }];
      charge.revision++;
      notifyFamily(state, charge.studentId, 'A tuition refund has been recorded.', [], { type: 'finance', classId: charge.classId, sourceId: charge.id, key: charge.id + ':refund:' + user.id + ':' + requestId });
      return detail(charge);
    });
  }
  fail(405, 'Method not allowed');
}
