import { isDeepStrictEqual } from 'node:util';
import { allocatePositions } from './ordered-rows.mjs';

export const workflowResources = ['attendance', 'leaveRequests', 'makeupBookings'];
const tableNames = { attendance: 'attendance_records', leaveRequests: 'leave_requests', makeupBookings: 'makeup_bookings' };
const keyOf = (resource, profile) => resource === 'attendance' ? profile?.sessionId : profile?.id;
const records = (center, key) => {
  if (center && Object.hasOwn(center, key) && !Array.isArray(center[key])) throw Error('Invalid workflow collection: ' + key);
  return center?.[key] ?? [];
};
export const packWorkflows = center => center === undefined ? undefined : Object.fromEntries(Object.entries(center).map(([key,value]) => [key, workflowResources.includes(key) ? [] : value]));

export async function createWorkflowTables(client, schema) {
  const base = `id TEXT PRIMARY KEY CHECK(length(id)>0), position BIGINT NOT NULL, profile JSONB NOT NULL CHECK(jsonb_typeof(profile)='object')`;
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".attendance_records (${base},
    FOREIGN KEY(id) REFERENCES "${schema}".class_sessions(id) DEFERRABLE INITIALLY DEFERRED,
    CHECK(profile->>'sessionId' IS NOT NULL AND profile->>'sessionId'=id))`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".leave_requests (${base},
    CHECK(profile->>'id' IS NOT NULL AND profile->>'id'=id),
    session_id TEXT GENERATED ALWAYS AS(profile->>'sessionId') STORED NOT NULL REFERENCES "${schema}".class_sessions(id) DEFERRABLE INITIALLY DEFERRED,
    student_id TEXT GENERATED ALWAYS AS(profile->>'studentId') STORED NOT NULL REFERENCES "${schema}".students(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".makeup_bookings (${base},
    CHECK(profile->>'id' IS NOT NULL AND profile->>'id'=id),
    source_session_id TEXT GENERATED ALWAYS AS(profile->>'sourceSessionId') STORED NOT NULL REFERENCES "${schema}".class_sessions(id) DEFERRABLE INITIALLY DEFERRED,
    target_session_id TEXT GENERATED ALWAYS AS(profile->>'targetSessionId') STORED NOT NULL REFERENCES "${schema}".class_sessions(id) DEFERRABLE INITIALLY DEFERRED,
    student_id TEXT GENERATED ALWAYS AS(profile->>'studentId') STORED NOT NULL REFERENCES "${schema}".students(id) DEFERRABLE INITIALLY DEFERRED,
    CHECK(source_session_id<>target_session_id))`);
  await client.query(`CREATE INDEX IF NOT EXISTS leave_requests_student_session_idx ON "${schema}".leave_requests(student_id,session_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS makeup_bookings_student_source_idx ON "${schema}".makeup_bookings(student_id,source_session_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS makeup_bookings_target_idx ON "${schema}".makeup_bookings(target_session_id)`);
}

export async function readWorkflows(client, schema, packed) {
  const result=await client.query(workflowResources.map(key=>`SELECT '${key}' AS resource,id,position,profile FROM "${schema}".${tableNames[key]}`).join(' UNION ALL ')+' ORDER BY resource,position,id');
  const rows=Object.fromEntries(workflowResources.map(key=>[key,[]]));
  for(const row of result.rows)rows[row.resource].push(row);
  const center=packed===undefined?undefined:{...packed};
  for(const key of workflowResources){const present=packed&&Object.hasOwn(packed,key);if((present&&(!Array.isArray(packed[key])||packed[key].length))||(!present&&rows[key].length))throw Error('Inconsistent relational workflow: '+key);if(present)center[key]=rows[key].map(row=>row.profile);}
  return {center,rows};
}

export async function writeWorkflows(client,schema,before,after,stored={}) {
  const removed={};
  for(const key of workflowResources){
    const old=records(before,key),next=records(after,key),previous=new Map(old.map(profile=>[keyOf(key,profile),profile]));
    const ranks=new Map((stored[key]||[]).map(row=>[row.id,BigInt(row.position)]));
    const positions=allocatePositions(old.map(profile=>({id:keyOf(key,profile)})),next.map(profile=>({id:keyOf(key,profile)})),ranks);
    const ids=new Set(),changed=[];
    next.forEach((profile,index)=>{const id=keyOf(key,profile);if(typeof id!=='string'||!id||ids.has(id))throw Error('Invalid or duplicate workflow key: '+key);ids.add(id);if(ranks.get(id)!==positions[index]||!isDeepStrictEqual(previous.get(id),profile))changed.push({id,position:positions[index].toString(),profile});});
    removed[key]=[...previous.keys()].filter(id=>!ids.has(id));
    if(changed.length)await client.query(`INSERT INTO "${schema}".${tableNames[key]}(id,position,profile) SELECT id,position,profile FROM jsonb_to_recordset($1::jsonb) AS incoming(id text,position bigint,profile jsonb) ON CONFLICT(id) DO UPDATE SET position=EXCLUDED.position,profile=EXCLUDED.profile`,[JSON.stringify(changed)]);
  }
  for(const key of [...workflowResources].reverse())if(removed[key].length)await client.query(`DELETE FROM "${schema}".${tableNames[key]} WHERE id=ANY($1::text[])`,[removed[key]]);
}
