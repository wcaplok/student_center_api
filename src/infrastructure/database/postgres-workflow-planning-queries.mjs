import {linkedStudents} from '../../modules/access/policy.mjs';
import {queryCenter} from './postgres-center-queries.mjs';

export async function readWorkflowPlanning(client, schema, user, selection) {
  const state = {students: [], center: {sessions: [], classes: [], rooms: [], branches: [], enrollments: [], attendance: [], makeupBookings: []}};
  if (!user) return state;
  const center = state.center, own = linkedStudents(user);
  const profiles = async (table, condition, params) => (await client.query(`SELECT profile FROM "${schema}".${table} WHERE ${condition} ORDER BY position,id`, params)).rows.map(row=>row.profile);
  if (selection.kind === 'report') {
    const family = ['parent','student'].includes(user.role);
    center.classes = (await queryCenter(client,schema,{resource:'classes'},user)).map(row=>row.profile);
    const classIds = center.classes.map(row=>row.id);
    center.enrollments = await profiles('enrollments','class_id=ANY($1::text[]) AND (NOT $2::boolean OR student_id=ANY($3::text[]))',[classIds,family,own]);
    center.sessions = await profiles('class_sessions','class_id=ANY($1::text[])',[classIds]);
    center.branches = await profiles('branches','id=ANY($1::text[])',[center.classes.map(row=>row.branchId)]);
    center.attendance = (await client.query(`SELECT jsonb_build_object('sessionId',id,'finalizedAt',profile->'finalizedAt',
      'entries',COALESCE((SELECT jsonb_agg(jsonb_build_object('studentId',entry->'studentId','status',entry->'status','lateMinutes',entry->'lateMinutes','makeupBookingId',entry->'makeupBookingId') ORDER BY ordinal)
        FROM jsonb_array_elements(COALESCE(profile->'entries','[]'::jsonb)) WITH ORDINALITY AS entries(entry,ordinal)
        WHERE NOT $2::boolean OR entry->>'studentId'=ANY($3::text[])),'[]'::jsonb)) AS profile
      FROM "${schema}".attendance_records WHERE id=ANY($1::text[]) AND COALESCE(profile->>'finalizedAt','')<>'' ORDER BY position,id`,[center.sessions.map(row=>row.id),family,own])).rows.map(row=>row.profile);
    const ids = [...new Set([...own,...center.enrollments.map(row=>row.studentId),...center.attendance.flatMap(row=>row.entries.map(entry=>entry.studentId))])];
    state.students = (await client.query(`SELECT jsonb_build_object('id',id,'fullName',profile->'fullName') AS profile FROM "${schema}".students WHERE id=ANY($1::text[]) ORDER BY position,id`,[ids])).rows.map(row=>row.profile);
    return state;
  }
  const studentId = selection.studentId, sourceId = selection.sourceSessionId;
  if (!own.includes(studentId)) return state;
  center.sessions = await profiles('class_sessions','id=$1',[sourceId]);
  const source = center.sessions[0];
  center.classes = await profiles('classes','id=$1',[source?.classId??null]);
  const sourceGroup = center.classes[0];
  const attendance = await client.query(`SELECT jsonb_build_object('sessionId',id,'finalizedAt',profile->'finalizedAt',
    'entries',CASE WHEN id=$1 THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('studentId',entry->'studentId','status',entry->'status','makeupBookingId',entry->'makeupBookingId'))
      FROM jsonb_array_elements(COALESCE(profile->'entries','[]'::jsonb)) AS entry WHERE entry->>'studentId'=$2),'[]'::jsonb) ELSE '[]'::jsonb END) AS profile
    FROM "${schema}".attendance_records WHERE id=$1 AND COALESCE(profile->>'finalizedAt','')<>''`,[sourceId,studentId]);
  center.attendance = attendance.rows.map(row=>row.profile);
  // Missing/ineligible source context is left to the existing handler for the exact error.
  const original = center.attendance[0]?.entries.find(row=>row.studentId===studentId);
  if (!source?.active || !sourceGroup?.active || original?.status!=='excused' || original.makeupBookingId) return state;
  center.makeupBookings = (await client.query(`SELECT jsonb_build_object('studentId',student_id,'sourceSessionId',source_session_id,'targetSessionId',target_session_id,'status',profile->'status') AS profile FROM "${schema}".makeup_bookings WHERE student_id=$1 ORDER BY position,id`,[studentId])).rows.map(row=>row.profile);
  if (center.makeupBookings.some(row=>row.sourceSessionId===sourceId&&row.status!=='cancelled')) return state;
  // Keep JSON field presence/null distinctions identical to strict equality in the handler.
  const candidates = await client.query(`SELECT id FROM "${schema}".classes WHERE id<>$1 AND profile->'branchId' IS NOT DISTINCT FROM $2::jsonb AND profile->'courseId' IS NOT DISTINCT FROM $3::jsonb`,[sourceGroup.id,JSON.stringify(sourceGroup.branchId)??null,JSON.stringify(sourceGroup.courseId)??null]);
  const candidateIds = candidates.rows.map(row=>row.id);
  const owned = await client.query(`SELECT class_id,jsonb_build_object('studentId',student_id,'classId',class_id,'active',profile->'active','joinedAt',profile->'joinedAt','lifecycle',COALESCE(NULLIF(profile->'lifecycle','null'::jsonb),'[]'::jsonb)) AS profile FROM "${schema}".enrollments WHERE student_id=$1 ORDER BY position,id`,[studentId]);
  const reserved = center.makeupBookings.filter(row=>row.status==='booked').map(row=>row.targetSessionId);
  center.sessions = await profiles('class_sessions','id=$1 OR class_id=ANY($2::text[]) OR class_id=ANY($3::text[]) OR id=ANY($4::text[])',[sourceId,candidateIds,owned.rows.map(row=>row.class_id),reserved]);
  center.classes = await profiles('classes','id=ANY($1::text[])',[center.sessions.map(row=>row.classId)]);
  center.rooms = (await client.query(`SELECT jsonb_build_object('id',id,'active',profile->'active','capacity',profile->'capacity') AS profile FROM "${schema}".rooms WHERE id=ANY($1::text[]) ORDER BY position,id`,[center.sessions.map(row=>row.roomId)])).rows.map(row=>row.profile);
  const capacity = await client.query(`SELECT jsonb_build_object('classId',class_id,'active',profile->'active','joinedAt',profile->'joinedAt',
    'lifecycle',COALESCE((SELECT jsonb_agg(jsonb_build_object('type',change->'type','effectiveDate',change->'effectiveDate','resumeDate',change->'resumeDate')) FROM jsonb_array_elements(COALESCE(NULLIF(profile->'lifecycle','null'::jsonb),'[]'::jsonb)) AS change),'[]'::jsonb)) AS profile
    FROM "${schema}".enrollments WHERE class_id=ANY($1::text[]) AND student_id IS DISTINCT FROM $2::text ORDER BY position,id`,[candidateIds,studentId]);
  center.enrollments = [...owned.rows.map(row=>row.profile),...capacity.rows.map(row=>row.profile)];
  const targets = center.sessions.filter(row=>candidateIds.includes(row.classId)).map(row=>row.id);
  const otherBookings = await client.query(`SELECT jsonb_build_object('targetSessionId',target_session_id,'status',profile->'status') AS profile FROM "${schema}".makeup_bookings WHERE target_session_id=ANY($1::text[]) AND student_id IS DISTINCT FROM $2::text AND profile->>'status'='booked' ORDER BY position,id`,[targets,studentId]);
  center.makeupBookings.push(...otherBookings.rows.map(row=>row.profile));
  const finalized = await client.query(`SELECT jsonb_build_object('sessionId',id,'finalizedAt',profile->'finalizedAt','entries','[]'::jsonb) AS profile FROM "${schema}".attendance_records WHERE id=ANY($1::text[]) AND id<>$2 AND COALESCE(profile->>'finalizedAt','')<>'' ORDER BY position,id`,[targets,sourceId]);
  center.attendance.push(...finalized.rows.map(row=>row.profile));
  return state;
}
