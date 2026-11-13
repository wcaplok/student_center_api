import { linkedStudents } from '../../modules/access/policy.mjs';
const tables={branches:'branches',rooms:'rooms',subjects:'subjects',courses:'courses',classes:'classes',enrollments:'enrollments',sessions:'class_sessions'};

export async function queryCenter(client,schema,selection,user){
 const {resource,id}=selection,table=tables[resource];if(!table)throw Error('Unknown center read resource');
 const family=['parent','student'].includes(user.role);
 const classScope=alias=>`($1='admin' OR ($1='manager' AND ${alias}.branch_id=ANY($3::text[])) OR ($1='teacher' AND ${alias}.teacher_id=$2) OR ($1='assistant' AND ${alias}.id=ANY($4::text[])) OR ($1 IN ('parent','student') AND EXISTS(SELECT 1 FROM "${schema}".enrollments AS member WHERE member.class_id=${alias}.id AND member.student_id=ANY($5::text[]))))`;
 const viaClass=classId=>`EXISTS(SELECT 1 FROM "${schema}".classes AS owned WHERE owned.id=${classId} AND ${classScope('owned')})`;
 const historical=`(EXISTS(SELECT 1 FROM "${schema}".attendance_records AS attendance WHERE attendance.id=record.id AND COALESCE(attendance.profile->>'finalizedAt','')<>'' AND EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(attendance.profile->'entries','[]'::jsonb)) AS entries(entry) WHERE entry->>'studentId'=ANY($5::text[]))) OR EXISTS(SELECT 1 FROM "${schema}".makeup_bookings AS booking WHERE booking.target_session_id=record.id AND booking.student_id=ANY($5::text[]) AND booking.profile->>'status' IS DISTINCT FROM 'cancelled'))`;
 let scope;
 if(resource==='branches')scope=`($1='admin' OR ($1='manager' AND record.id=ANY($3::text[])))`;
 else if(resource==='rooms')scope=`($1='admin' OR ($1='manager' AND record.branch_id=ANY($3::text[])))`;
 else if(['subjects','courses'].includes(resource))scope=`$1 IN ('admin','manager')`;
 else if(resource==='classes')scope=classScope('record');
 else if(resource==='enrollments')scope=`($1='admin' OR ($1 IN ('parent','student') AND record.student_id=ANY($5::text[])) OR ($1 NOT IN ('parent','student') AND ${viaClass('record.class_id')}))`;
 else scope=`($1='admin' OR ${viaClass('record.class_id')} OR ${historical})`;
 const extra=resource==='sessions'&&family?`,${historical} AS historical_access,COALESCE((SELECT jsonb_agg(member.profile ORDER BY member.position,member.id) FROM "${schema}".enrollments AS member WHERE member.class_id=record.class_id AND member.student_id=ANY($5::text[])),'[]'::jsonb) AS memberships`:'';
 const result=await client.query(`SELECT record.profile ${extra} FROM "${schema}".${table} AS record WHERE $1::text IS NOT NULL AND $2::text IS NOT NULL AND $3::text[] IS NOT NULL AND $4::text[] IS NOT NULL AND $5::text[] IS NOT NULL AND ($6::text IS NULL OR record.id=$6) AND (${scope}) ORDER BY record.position,record.id`,[user.role,user.id,user.branchIds??[],user.classIds??[],linkedStudents(user),id??null]);
 return result.rows;
}
