import { systemSettings, tuitionModes } from '../settings/settings.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { rows, save } from '../../shared/state.mjs';
import { textValue } from '../../shared/validation.mjs';
import { classAccess } from '../access/policy.mjs';
import { centerDate, effectiveTime, enrollmentActiveOn } from '../enrollments/policy.mjs';
import { notifyFamily } from '../notifications/service.mjs';

const MAX = 1000000000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function date(value, fail) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail(400, 'Use a valid YYYY-MM-DD date');
  return value;
}
function amount(value, fail, zero = false) {
  if (!Number.isSafeInteger(value) || value < (zero ? 0 : 1) || value > MAX) fail(400, 'Use a whole VND amount up to 1,000,000,000');
  return value;
}
export function handleBilling({ db, user, path, method, input = {}, fail }) {
  if (!['admin', 'manager'].includes(user.role)) fail(403, 'Only Admin and branch managers can manage billing');
  const state = db.state;
  const group = id => rows(state, 'classes').find(row => row.id === id);
  const access = id => classAccess(user, group(id), state);
  const plans = () => rows(state, 'billingPlans');
  const planView = row => { const { history, ...value } = row; return { ...value, className: group(row.classId)?.name }; };
  if (path === '/api/v1/billing-plans' && method === 'GET') return plans().filter(row => access(row.classId)).map(planView);
  const match = path.match(/^\/api\/v1\/billing-plans\/([^/]+)(?:\/(archive))?$/);
  const existing = match && plans().find(row => row.id === match[1]);
  if (match && !match[2] && method === 'GET') {
    if (!existing || !access(existing.classId)) fail(404, 'Billing plan not found');
    return planView(existing);
  }
  if ((path === '/api/v1/billing-plans' && method === 'POST') || (match && !match[2] && method === 'PUT')) {
    if (match && (!existing || !access(existing.classId))) fail(404, 'Billing plan not found');
    if (!group(input.classId)?.active || !access(input.classId)) fail(403, 'Class is outside your financial scope');
    if (existing && (input.revision !== existing.revision || !existing.active)) fail(409, 'Plan changed or was archived. Refresh');
    if (existing && input.classId !== existing.classId) fail(400, 'The plan class cannot change');
    const mode = input.mode === undefined ? (existing?.mode ?? systemSettings(state).tuitionMode) : input.mode;
    if (!tuitionModes.includes(mode)) fail(400, 'Choose fixed period or per scheduled session');
    const record = { id: existing?.id ?? randomUUID(), classId: input.classId, name: textValue(input.name, 'plan name', 150, fail),
      mode, rate: amount(input.rate, fail), active: true, revision: (existing?.revision ?? 0) + 1,
      createdBy: existing?.createdBy ?? user.id, createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedBy: user.id, updatedAt: new Date().toISOString(), history: existing?.history ?? [] };
    if (existing) { const { history, ...before } = existing; record.history = [...history, before]; }
    return save(db, () => {
      state.center = { ...state.center, billingPlans: [...plans().filter(row => row.id !== record.id), record] };
      return planView(record);
    });
  }
  if (match?.[2] === 'archive' && method === 'POST') {
    if (!existing || !access(existing.classId)) fail(404, 'Billing plan not found');
    if (input.revision !== existing.revision) fail(409, 'Plan changed. Refresh');
    const reason = textValue(input.reason, 'archive reason', 1000, fail);
    return save(db, () => {
      const { history, ...before } = existing;
      existing.history = [...history, before];
      Object.assign(existing, { active: false, archiveReason: reason, revision: existing.revision + 1,
        updatedBy: user.id, updatedAt: new Date().toISOString() });
      return planView(existing);
    });
  }
  if (path === '/api/v1/billing/runs' && method === 'GET') return rows(state, 'billingRuns').filter(row => access(row.classId));
  if (!['/api/v1/billing/preview', '/api/v1/billing/confirm'].includes(path) || method !== 'POST') fail(405, 'Method not allowed');
  const plan = plans().find(row => row.id === input.planId);
  if (!plan || !access(plan.classId)) fail(404, 'Billing plan not found');
  const periodStart = date(input.periodStart, fail), periodEnd = date(input.periodEnd, fail), dueDate = date(input.dueDate, fail);
  if (periodEnd < periodStart || effectiveTime(periodEnd) - effectiveTime(periodStart) > 365 * 86400000) fail(400, 'Billing period must be 1–366 days');
  const discounts = input.discounts ?? [];
  if (!Array.isArray(discounts) || discounts.length > 100 || new Set(discounts.map(row => row?.studentId)).size !== discounts.length) fail(400, 'Use at most 100 unique student discounts');
  const normalized = discounts.map(row => ({ studentId: textValue(row?.studentId, 'student ID', 100, fail),
    amount: amount(row.amount, fail), reason: textValue(row.reason, 'discount reason', 200, fail) })).sort((a, b) => a.studentId.localeCompare(b.studentId));
  const params = { planId: plan.id, periodStart, periodEnd, dueDate, discounts: normalized };
  const confirming = path.endsWith('/confirm');
  let requestId;
  if (confirming) {
    requestId = textValue(input.requestId, 'billing request ID', 100, fail);
    const previous = rows(state, 'billingRuns').find(row => row.requestId === requestId && row.createdBy === user.id);
    if (previous) {
      if (previous.requestDigest !== digest({ ...params, fingerprint: input.fingerprint }) || input.reviewed !== true) fail(409, 'Request ID was used for different billing details');
      return structuredClone(previous);
    }
  }
  if (!plan.active || !group(plan.classId)?.active) fail(409, 'Plan or class is no longer active');
  const enrollments = rows(state, 'enrollments').filter(row => row.classId === plan.classId);
  const ids = [...new Set(enrollments.map(row => row.studentId))].sort();
  const sessions = rows(state, 'sessions').filter(row => row.active && row.classId === plan.classId &&
    centerDate(row.startsAt) >= periodStart && centerDate(row.startsAt) <= periodEnd).sort((a,b) => a.id.localeCompare(b.id));
  const items = ids.map(studentId => {
    const own = enrollments.filter(row => row.studentId === studentId);
    const selected = sessions.filter(session => own.some(row => enrollmentActiveOn(row, session.startsAt)));
    const eligible = plan.mode === 'fixed_period'
      ? own.some(row => enrollmentActiveOn(row, effectiveTime(periodStart) + 86400000 - 1)) : selected.length > 0;
    const units = eligible ? plan.mode === 'fixed_period' ? 1 : selected.length : 0;
    const baseAmount = units * plan.rate;
    if (!Number.isSafeInteger(baseAmount) || baseAmount > MAX) fail(400, 'A generated charge exceeds the VND limit');
    const discount = normalized.find(row => row.studentId === studentId);
    if (discount && (!eligible || discount.amount > baseAmount)) fail(400, 'Discount exceeds an eligible student charge; refresh the preview');
    const total = baseAmount - (discount?.amount ?? 0);
    const overlaps = row => row.periodStart <= periodEnd && row.periodEnd >= periodStart;
    const covered = rows(state, 'billingRuns').filter(run => run.classId === plan.classId && overlaps(run) &&
      run.items.some(row => row.studentId === studentId && ['created', 'waived'].includes(row.status)));
    // Keep coverage even when a generated charge was voided; corrections use the ledger.
    const duplicate = rows(state, 'charges').filter(row => row.classId === plan.classId && row.studentId === studentId && row.billing && overlaps(row.billing));
    const manual = rows(state, 'charges').filter(row => row.classId === plan.classId && row.studentId === studentId && !row.billing &&
      !row.voidedAt && row.dueDate >= periodStart && row.dueDate <= periodEnd).map(row => row.id).sort();
    const status = covered.length || duplicate.length ? 'duplicate' : !eligible ? 'ineligible' : total === 0 ? 'waived' : 'ready';
    return { studentId, studentName: state.students.find(row => row.id === studentId)?.fullName ?? studentId,
      eligibilityAsOf: plan.mode === 'fixed_period' ? new Date(effectiveTime(periodStart) + 86400000 - 1).toISOString() : null,
      sessionDetails: plan.mode === 'per_session' ? selected.map(row => ({ id: row.id, startsAt: row.startsAt })) : [],
      enrollmentIds: own.map(row => row.id).filter(Boolean).sort(), sessionIds: plan.mode === 'per_session' ? selected.map(row => row.id) : [],
      units, baseAmount, discount: discount?.amount ?? 0, discountReason: discount?.reason ?? '', amount: ['ready', 'waived'].includes(status) ? total : 0, status,
      reason: status === 'duplicate' ? 'Already billed or waived for an overlapping period (including voided charges)' :
        status === 'ineligible' ? plan.mode === 'fixed_period' ? 'Not participating on the first billing day' : 'No eligible scheduled sessions' :
          status === 'waived' ? 'Fully waived with a recorded reason' : '',
      manualChargeIds: manual, existingChargeIds: duplicate.map(row => row.id).sort(), existingRunIds: covered.map(row => row.id).sort() };
  });
  if (normalized.some(discount => !ids.includes(discount.studentId))) fail(400, 'Discount student is outside this class');
  const preview = { ...params, classId: plan.classId, className: group(plan.classId).name, planName: plan.name,
    planRevision: plan.revision, mode: plan.mode, rate: plan.rate, items,
    chargeCount: items.filter(row => row.status === 'ready').length, waivedCount: items.filter(row => row.status === 'waived').length,
    total: items.filter(row => row.status === 'ready').reduce((sum, row) => sum + row.amount, 0) };
  const fingerprint = digest(preview);
  if (!confirming) return { ...preview, fingerprint };
  if (input.reviewed !== true) fail(400, 'Review the billing policy, discounts and existing manual charges before confirming');
  if (input.fingerprint !== fingerprint) fail(409, 'Billing preview changed. Preview and review again');
  if (!preview.chargeCount && !preview.waivedCount) fail(409, 'Nothing new to bill or waive');
  return save(db, () => {
    const runId = randomUUID(), createdAt = new Date().toISOString(), charges = [];
    const resultItems = items.map(item => {
      if (item.status !== 'ready') return item;
      const charge = { id: randomUUID(), classId: plan.classId, studentId: item.studentId, amount: item.amount,
        description: (plan.name + ' · ' + periodStart + ' – ' + periodEnd).slice(0, 300), dueDate,
        createdAt, createdBy: user.id, revision: 0, voidedAt: null,
        billing: { runId, planId: plan.id, planRevision: plan.revision, planName: plan.name, mode: plan.mode, rate: plan.rate,
          periodStart, periodEnd, units: item.units, baseAmount: item.baseAmount, discount: item.discount,
          discountReason: item.discountReason, sessionIds: item.sessionIds, sessionDetails: item.sessionDetails,
          eligibilityAsOf: item.eligibilityAsOf, enrollmentIds: item.enrollmentIds } };
      charges.push(charge);
      return { ...item, status: 'created', chargeId: charge.id };
    });
    const run = { ...preview, items: resultItems, id: runId, fingerprint, requestId,
      requestDigest: digest({ ...params, fingerprint: input.fingerprint }), createdBy: user.id, createdAt,
      chargeIds: charges.map(row => row.id) };
    state.center = { ...state.center, charges: [...rows(state, 'charges'), ...charges], billingRuns: [...rows(state, 'billingRuns'), run] };
    for (const charge of charges) notifyFamily(state, charge.studentId, 'A new tuition charge is available.', [], { type: 'finance', classId: charge.classId, sourceId: charge.id, key: charge.id + ':created' });
    for (const item of resultItems.filter(row => row.status === 'waived')) notifyFamily(state, item.studentId, 'Tuition for ' + periodStart + ' – ' + periodEnd + ' was fully waived.', [], { type: 'finance', classId: plan.classId, sourceId: runId, key: runId + ':waived' });
    return structuredClone(run);
  });
}
