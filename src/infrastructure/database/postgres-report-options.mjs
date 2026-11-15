import {linkedStudents} from '../../modules/access/policy.mjs';
import {queryCenter} from './postgres-center-queries.mjs';

export async function readReportOptions(client,schema,user) {
  const state={students:[],center:{classes:[],enrollments:[],branches:[]}};
  if(!user)return state;
  const own=linkedStudents(user),family=['parent','student'].includes(user.role),center=state.center;
  center.classes=(await queryCenter(client,schema,{resource:'classes'},user)).map(({profile})=>Object.fromEntries(['id','name','branchId','teacherId'].filter(key=>Object.hasOwn(profile,key)).map(key=>[key,profile[key]])));
  center.enrollments=(await client.query(`SELECT jsonb_build_object('classId',class_id,'studentId',student_id) AS profile FROM "${schema}".enrollments WHERE class_id=ANY($1::text[]) AND (NOT $2::boolean OR student_id=ANY($3::text[])) ORDER BY position,id`,[center.classes.map(row=>row.id),family,own])).rows.map(row=>row.profile);
  center.branches=(await client.query(`SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(profile) WHERE key IN ('id','name')) AS profile FROM "${schema}".branches WHERE id=ANY($1::text[]) ORDER BY position,id`,[center.classes.map(row=>row.branchId)])).rows.map(row=>row.profile);
  const ids=family?own:[...new Set(center.enrollments.map(row=>row.studentId))];
  state.students=(await client.query(`SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(profile) WHERE key IN ('id','fullName')) AS profile FROM "${schema}".students WHERE id=ANY($1::text[]) ORDER BY position,id`,[ids])).rows.map(row=>row.profile);
  return state;
}
