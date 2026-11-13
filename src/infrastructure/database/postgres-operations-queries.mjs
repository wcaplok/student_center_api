import {linkedStudents} from '../../modules/access/policy.mjs';

export async function readScopedOperations(client, schema, user, selection) {
  const center = {branches: [], classes: [], enrollments: [], notifications: [], notificationEvents: [], notificationDeliveries: [], notificationPreferences: [], notificationPolicies: [], notificationPolicyAudit: [], enrollmentRequests: []};
  const result = {students: [], center, recipientNames: []};
  if (!user) return result;
  const params = [user.role, user.id, user.branchIds ?? [], user.classIds ?? [], linkedStudents(user)];
  const anchor = '$1::text IS NOT NULL AND $2::text IS NOT NULL AND $3::text[] IS NOT NULL AND $4::text[] IS NOT NULL AND $5::text[] IS NOT NULL';
  const classScope = `($1='admin' OR ($1='manager' AND class.branch_id=ANY($3::text[])) OR ($1='teacher' AND class.teacher_id=$2) OR ($1='assistant' AND class.id=ANY($4::text[])))`;
  const recipientScope = `($1='admin' OR ($1 IN ('parent','student') AND event.student_id=ANY($5::text[])) OR (class.id IS NOT NULL AND ${classScope}))`;
  if (selection.kind === 'requests') {
    const rows = await client.query(`SELECT request.profile, enrollment.profile AS enrollment, class.profile AS class
      FROM "${schema}".enrollment_change_requests AS request
      LEFT JOIN "${schema}".enrollments AS enrollment ON enrollment.id=request.enrollment_id
      LEFT JOIN "${schema}".classes AS class ON class.id=enrollment.class_id
      WHERE ${anchor} AND (request.student_id=ANY($5::text[]) OR ($1 IN ('admin','manager') AND class.id IS NOT NULL AND ${classScope})) ORDER BY request.position,request.id`, params);
    center.enrollmentRequests = rows.rows.map(row => row.profile);
    center.enrollments = [...new Map(rows.rows.filter(row => row.enrollment).map(row => [row.enrollment.id,row.enrollment])).values()];
    center.classes = [...new Map(rows.rows.filter(row => row.class).map(row => [row.class.id,row.class])).values()];
    result.students = (await client.query(`SELECT profile FROM "${schema}".students WHERE id=ANY($1::text[]) ORDER BY position,id`, [center.enrollmentRequests.map(row => row.studentId)])).rows.map(row => row.profile);
    return result;
  }
  if (['options','settings'].includes(selection.kind)) {
    center.branches = (await client.query(`SELECT profile FROM "${schema}".branches WHERE $1::text='admin' OR ($1='manager' AND id=ANY($2::text[])) ORDER BY position,id`, [user.role,user.branchIds ?? []])).rows.map(row => row.profile);
    if (selection.kind === 'settings') {
      const branchId = selection.branchId ?? null;
      const allowed = branchId ? center.branches.some(row => row.id === branchId) : user.role === 'admin';
      if (allowed) {
        center.notificationPolicies = (await client.query(`SELECT profile FROM "${schema}".notification_policies WHERE profile->>'scope'='center' OR (profile->>'scope'='branch' AND branch_id=$1::text) ORDER BY position,id`, [branchId])).rows.map(row => row.profile);
        center.notificationPolicyAudit = (await client.query(`SELECT profile FROM "${schema}".notification_policy_audit WHERE profile->>'scope'=$1 AND branch_id IS NOT DISTINCT FROM $2::text ORDER BY position,id`, [branchId ? 'branch' : 'center',branchId])).rows.map(row => row.profile);
      }
    }
    return result;
  }
  if (selection.kind === 'preferences') {
    center.notificationPreferences = (await client.query(`SELECT profile FROM "${schema}".notification_preferences WHERE id=$1`, [user.id])).rows.map(row => row.profile);
    return result;
  }
  const deliveries = selection.kind === 'deliveries';
  const scope = deliveries
    ? `(($1='admin' OR ($1='manager' AND COALESCE(event.profile->>'branchId','')<>'' AND event.profile->>'branchId'=ANY($3::text[]) AND class.id IS NOT NULL AND ${classScope})) OR (record.recipient_id=$2 AND ${recipientScope}))`
    : `(record.recipient_id=$2 AND (COALESCE(record.event_id,'')='' OR (event.id IS NOT NULL AND ${recipientScope})))`;
  const rows = await client.query(`SELECT record.profile, event.profile AS event, class.profile AS class
    FROM "${schema}".${deliveries ? 'notification_deliveries' : 'notification_inbox'} AS record
    ${deliveries ? 'JOIN' : 'LEFT JOIN'} "${schema}".notification_events AS event ON event.id=record.event_id
    LEFT JOIN "${schema}".classes AS class ON class.id=event.profile->>'classId'
    WHERE ${anchor} AND ${scope} ORDER BY record.position,record.id`, params);
  center[deliveries ? 'notificationDeliveries' : 'notifications'] = rows.rows.map(row => row.profile);
  center.notificationEvents = [...new Map(rows.rows.filter(row => row.event).map(row => [row.event.id,row.event])).values()];
  center.classes = [...new Map(rows.rows.filter(row => row.class).map(row => [row.class.id,row.class])).values()];
  if (deliveries) {
    result.students = (await client.query(`SELECT profile FROM "${schema}".students WHERE id=ANY($1::text[]) ORDER BY position,id`, [center.notificationEvents.map(row => row.studentId)])).rows.map(row => row.profile);
    result.recipientNames = (await client.query(`SELECT jsonb_build_object('id',id,'username',profile->>'username') AS profile FROM "${schema}".accounts WHERE id=ANY($1::text[]) ORDER BY position,id`, [center.notificationDeliveries.map(row => row.recipientId)])).rows.map(row => row.profile);
  }
  return result;
}
