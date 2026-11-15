import {deliveryPagination,deliveryWindow} from '../../modules/notifications/pagination.mjs';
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
  let records;
  if (deliveries) {
    const query = new URLSearchParams(Object.entries(selection.deliveryQuery ?? {}).filter(([,value])=>value!==null&&value!==undefined));
    const page = deliveryPagination(query), window = deliveryWindow(page);
    const filters = ['status','channel','type'].map(key=>query.get(key)||null);
    const validFilters = filters.every(value=>!value?.includes('\0'));
    const values = [...params,...filters.map(value=>value?.includes('\0')?null:value),window.limit,window.offset,validFilters];
    const selected = await client.query(`WITH matched AS MATERIALIZED (
      SELECT record.id,record.position FROM "${schema}".notification_deliveries AS record
      JOIN "${schema}".notification_events AS event ON event.id=record.event_id
      LEFT JOIN "${schema}".classes AS class ON class.id=event.profile->>'classId'
      WHERE ${anchor} AND ${scope} AND $11::boolean
        AND ($6::text IS NULL OR record.profile->'status'=to_jsonb($6::text))
        AND ($7::text IS NULL OR record.profile->'channel'=to_jsonb($7::text))
        AND ($8::text IS NULL OR event.profile->'type'=to_jsonb($8::text))
      ), page AS (SELECT id FROM matched ORDER BY position DESC,id DESC LIMIT $9::bigint OFFSET $10::bigint)
      SELECT (SELECT count(*) FROM matched) AS total, COALESCE((SELECT jsonb_agg(jsonb_build_object('profile',record.profile,'event',event.profile,'class',class.profile) ORDER BY record.position DESC,record.id DESC)
        FROM page JOIN "${schema}".notification_deliveries AS record ON record.id=page.id
        JOIN "${schema}".notification_events AS event ON event.id=record.event_id
        LEFT JOIN "${schema}".classes AS class ON class.id=event.profile->>'classId'),'[]'::jsonb) AS records`,values);
    records = selected.rows[0].records;
    result.deliveryPage = {total:Number(selected.rows[0].total),...page};
  } else {
    records = (await client.query(`SELECT record.profile,event.profile AS event,class.profile AS class
      FROM "${schema}".notification_inbox AS record LEFT JOIN "${schema}".notification_events AS event ON event.id=record.event_id
      LEFT JOIN "${schema}".classes AS class ON class.id=event.profile->>'classId'
      WHERE ${anchor} AND ${scope} ORDER BY record.position,record.id`,params)).rows;
  }
  center[deliveries ? 'notificationDeliveries' : 'notifications'] = records.map(row => row.profile);
  center.notificationEvents = [...new Map(records.filter(row => row.event).map(row => [row.event.id,row.event])).values()];
  center.classes = [...new Map(records.filter(row => row.class).map(row => [row.class.id,row.class])).values()];
  if (deliveries) {
    result.students = (await client.query(`SELECT profile FROM "${schema}".students WHERE id=ANY($1::text[]) ORDER BY position,id`, [center.notificationEvents.map(row => row.studentId)])).rows.map(row => row.profile);
    result.recipientNames = (await client.query(`SELECT jsonb_build_object('id',id,'username',profile->>'username') AS profile FROM "${schema}".accounts WHERE id=ANY($1::text[]) ORDER BY position,id`, [center.notificationDeliveries.map(row => row.recipientId)])).rows.map(row => row.profile);
  }
  return result;
}
