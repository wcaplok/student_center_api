import {readWorkflowPlanning} from './postgres-workflow-planning-queries.mjs';
import {classAccess, linkedStudents} from '../../modules/access/policy.mjs';

export async function readScopedWorkflow(client, schema, user, selection) {
  if (['options','report'].includes(selection.kind)) return readWorkflowPlanning(client,schema,user,selection);
  const state = {students: [], center: {sessions: [], classes: [], enrollments: [], attendance: [], leaveRequests: [], makeupBookings: []}};
  if (!user) return state;
  const center = state.center, own = linkedStudents(user), family = ['parent','student'].includes(user.role);
  const profiles = async (table, condition, params) => (await client.query(`SELECT profile FROM "${schema}".${table} WHERE ${condition} ORDER BY position,id`, params)).rows.map(row => row.profile);
  const loadClasses = async () => {center.classes = await profiles('classes','id=ANY($1::text[])',[center.sessions.map(row => row.classId)]);};
  const loadNames = async ids => {state.students = (await client.query(`SELECT jsonb_build_object('id',id,'fullName',profile->'fullName') AS profile FROM "${schema}".students WHERE id=ANY($1::text[]) ORDER BY position,id`, [[...new Set(ids)]])).rows.map(row => row.profile);};
  const familyAttendance = async (condition, params) => (await client.query(`SELECT jsonb_set(profile-'audit','{entries}',
    CASE WHEN COALESCE(profile->>'finalizedAt','')<>'' THEN COALESCE((SELECT jsonb_agg(entry ORDER BY ordinal)
      FROM jsonb_array_elements(COALESCE(profile->'entries','[]'::jsonb)) WITH ORDINALITY AS entries(entry,ordinal)
      WHERE entry->>'studentId'=ANY($1::text[])),'[]'::jsonb) ELSE '[]'::jsonb END)
    || CASE WHEN COALESCE(profile->>'finalizedAt','')='' THEN '{"taughtContent":""}'::jsonb ELSE '{}'::jsonb END AS profile
    FROM "${schema}".attendance_records WHERE ${condition} ORDER BY position,id`, [own,...params])).rows.map(row => row.profile);
  if (selection.kind === 'attendance') {
    center.sessions = await profiles('class_sessions','id=$1',[selection.id]);
    await loadClasses();
    const staff = ['admin','manager','teacher','assistant'].includes(user.role) && classAccess(user,center.classes[0],state);
    if (!staff && !family) return state;
    center.attendance = staff ? (await client.query(`SELECT profile-'audit' AS profile FROM "${schema}".attendance_records WHERE id=$1 ORDER BY position,id`,[selection.id])).rows.map(row => row.profile) : await familyAttendance('id=$2',[selection.id]);
    center.enrollments = await profiles('enrollments','class_id=ANY($1::text[]) AND ($2::boolean OR student_id=ANY($3::text[]))',[center.classes.map(row => row.id),!!staff,own]);
    center.leaveRequests = await profiles('leave_requests','session_id=$1 AND ($2::boolean OR student_id=ANY($3::text[]))',[selection.id,!!staff,own]);
    center.makeupBookings = await profiles('makeup_bookings','(source_session_id=$1 OR target_session_id=$1) AND ($2::boolean OR student_id=ANY($3::text[]))',[selection.id,!!staff,own]);
    await loadNames([...center.enrollments.map(row=>row.studentId),...center.makeupBookings.map(row=>row.studentId),...center.attendance.flatMap(row=>row.entries.map(entry=>entry.studentId))]);
    return state;
  }
  if (selection.kind === 'absences') {
    if (!own.length) return state;
    center.attendance = await familyAttendance(`COALESCE(profile->>'finalizedAt','')<>'' AND EXISTS(SELECT 1 FROM "${schema}".class_sessions AS session WHERE session.id=attendance_records.id AND session.profile->>'active'='true') AND EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(profile->'entries','[]'::jsonb)) AS entry WHERE entry->>'studentId'=ANY($1::text[]))`,[]);
    center.sessions = await profiles('class_sessions','id=ANY($1::text[])',[center.attendance.map(row=>row.sessionId)]);
    await loadClasses();
    center.enrollments = await profiles('enrollments','class_id=ANY($1::text[]) AND student_id=ANY($2::text[])',[center.classes.map(row=>row.id),own]);
    await loadNames(own);
    return state;
  }
  const bookings = selection.kind === 'bookings';
  const classScope = alias => `(${alias}.id IS NOT NULL AND ($1='admin' OR ($1='manager' AND ${alias}.branch_id=ANY($3::text[])) OR ($1='teacher' AND ${alias}.teacher_id=$2) OR ($1='assistant' AND ${alias}.id=ANY($4::text[]))))`;
  const sourceId = bookings ? 'record.source_session_id' : "COALESCE(record.profile->>'sourceSessionId',record.session_id)";
  const rows = await client.query(`SELECT record.profile FROM "${schema}".${bookings ? 'makeup_bookings' : 'leave_requests'} AS record
    LEFT JOIN "${schema}".class_sessions AS source ON source.id=${sourceId}
    LEFT JOIN "${schema}".classes AS source_class ON source_class.id=source.class_id
    ${bookings ? `LEFT JOIN "${schema}".class_sessions AS target ON target.id=record.target_session_id LEFT JOIN "${schema}".classes AS target_class ON target_class.id=target.class_id` : ''}
    WHERE $1::text IS NOT NULL AND $2::text IS NOT NULL AND $3::text[] IS NOT NULL AND $4::text[] IS NOT NULL AND $5::text[] IS NOT NULL
      AND (record.student_id=ANY($5::text[]) OR ${classScope('source_class')} ${bookings ? 'OR '+classScope('target_class') : ''})
    ORDER BY record.position,record.id`, [user.role,user.id,user.branchIds??[],user.classIds??[],own]);
  center[bookings ? 'makeupBookings' : 'leaveRequests'] = rows.rows.map(row=>row.profile);
  const sessionIds = rows.rows.flatMap(({profile})=>[profile.sourceSessionId??profile.sessionId,profile.targetSessionId]).filter(Boolean);
  center.sessions = await profiles('class_sessions','id=ANY($1::text[])',[sessionIds]);
  await loadClasses();
  await loadNames(rows.rows.map(row=>row.profile.studentId));
  return state;
}
