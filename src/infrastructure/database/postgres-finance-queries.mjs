import {linkedStudents} from '../../modules/access/policy.mjs';
import {queryCenter} from './postgres-center-queries.mjs';

// SQL selects authorized records; the existing ledger/report handlers calculate all money.
export async function readScopedFinance(client, schema, user, selection) {
  const center = {classes: [], enrollments: [], branches: [], charges: [], payments: [], refunds: [], chargeAdjustments: []};
  if (!user) return {students: [], center};
  const own = linkedStudents(user);
  const family = ['parent', 'student'].includes(user.role);
  const result = await client.query(`SELECT charge.profile, class.profile AS class_profile
    FROM "${schema}".tuition_charges AS charge
    JOIN "${schema}".classes AS class ON class.id=charge.class_id
    WHERE ($1::text='admin' OR ($1='manager' AND class.branch_id=ANY($2::text[]))
      OR ($1 IN ('parent','student') AND charge.student_id=ANY($3::text[])))
      AND ($4::text IS NULL OR charge.id=$4)
    ORDER BY charge.position,charge.id`, [user.role, user.branchIds ?? [], own, selection.id ?? null]);
  center.charges = result.rows.map(row => row.profile);
  // Include empty classes for report-filter validation, plus charge-only family history for names.
  const classes = await queryCenter(client, schema, {resource: 'classes'}, user);
  const byId = new Map(classes.map(row => [row.profile.id, row.profile]));
  for (const row of result.rows) byId.set(row.class_profile.id, row.class_profile);
  center.classes = [...byId.values()];
  const classIds = [...byId.keys()];
  center.enrollments = (await client.query(`SELECT profile FROM "${schema}".enrollments
    WHERE class_id=ANY($1::text[]) AND (NOT $2::boolean OR student_id=ANY($3::text[]))
    ORDER BY position,id`, [classIds, family, own])).rows.map(row => row.profile);
  const studentIds = [...new Set([...own, ...center.charges.map(row => row.studentId), ...center.enrollments.map(row => row.studentId)])];
  const students = (await client.query(`SELECT profile FROM "${schema}".students WHERE id=ANY($1::text[]) ORDER BY position,id`, [studentIds])).rows.map(row => row.profile);
  center.branches = (await client.query(`SELECT profile FROM "${schema}".branches WHERE id=ANY($1::text[]) ORDER BY position,id`, [center.classes.map(row => row.branchId)])).rows.map(row => row.profile);
  const chargeIds = center.charges.map(row => row.id);
  center.payments = (await client.query(`SELECT profile FROM "${schema}".tuition_payments WHERE charge_id=ANY($1::text[]) ORDER BY position,id`, [chargeIds])).rows.map(row => row.profile);
  center.refunds = (await client.query(`SELECT profile FROM "${schema}".tuition_refunds WHERE payment_id=ANY($1::text[]) ORDER BY position,id`, [center.payments.map(row => row.id)])).rows.map(row => row.profile);
  center.chargeAdjustments = (await client.query(`SELECT profile FROM "${schema}".tuition_adjustments WHERE charge_id=ANY($1::text[]) ORDER BY position,id`, [chargeIds])).rows.map(row => row.profile);
  return {students, center};
}
