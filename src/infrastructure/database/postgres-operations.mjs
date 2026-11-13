import {isDeepStrictEqual} from 'node:util';
import {allocatePositions} from './ordered-rows.mjs';

export const operationsResources = ['notificationEvents', 'notificationPreferences', 'notificationPolicies', 'notificationPolicyAudit', 'notifications', 'notificationDeliveries', 'enrollmentRequests'];
export const operationsTables = {notificationEvents:'notification_events',notificationPreferences:'notification_preferences',notificationPolicies:'notification_policies',notificationPolicyAudit:'notification_policy_audit',notifications:'notification_inbox',notificationDeliveries:'notification_deliveries',enrollmentRequests:'enrollment_change_requests'};
const tables=operationsTables;
const keyOf=(key,profile)=>key==='notificationPreferences'?profile?.userId:key==='notificationPolicies'?(profile&&['center','branch'].includes(profile.scope)?JSON.stringify([profile.scope,profile.branchId??null]):null):profile?.id;
const records = (center, key) => {
  if (center && Object.hasOwn(center, key) && !Array.isArray(center[key])) throw Error('Invalid operations collection: ' + key);
  return center?.[key] ?? [];
};
export const packOperations = center => center === undefined ? undefined : Object.fromEntries(
  Object.entries(center).map(([key, value]) => [key, operationsResources.includes(key) ? [] : value]));

export async function createOperationsTables(client, schema) {
  const base = `id TEXT PRIMARY KEY CHECK(length(id)>0),position BIGINT NOT NULL,profile JSONB NOT NULL CHECK(jsonb_typeof(profile)='object')`;
  const normal = `CHECK(profile->>'id' IS NOT NULL AND profile->>'id'=id)`;
  const eventLink = `event_id TEXT GENERATED ALWAYS AS(profile->>'eventId') STORED REFERENCES "${schema}".notification_events(id) DEFERRABLE INITIALLY DEFERRED`;
  const recipient = `recipient_id TEXT GENERATED ALWAYS AS(profile->>'recipientId') STORED`;
  // Recipient/actor/student/source IDs in notification history survive account/profile removal.
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".notification_events(${base},${normal},event_type TEXT GENERATED ALWAYS AS(profile->>'type') STORED,event_key TEXT GENERATED ALWAYS AS(profile->>'key') STORED,student_id TEXT GENERATED ALWAYS AS(profile->>'studentId') STORED,UNIQUE(event_type,event_key,student_id))`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".notification_preferences(${base},CHECK(profile->>'userId' IS NOT NULL AND profile->>'userId'=id))`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".notification_policies(${base},branch_id TEXT GENERATED ALWAYS AS(profile->>'branchId') STORED REFERENCES "${schema}".branches(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".notification_policy_audit(${base},${normal},branch_id TEXT GENERATED ALWAYS AS(profile->>'branchId') STORED REFERENCES "${schema}".branches(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".notification_inbox(${base},${normal},${eventLink},${recipient},UNIQUE(event_id,recipient_id))`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".notification_deliveries(${base},${normal},${eventLink},${recipient},channel TEXT GENERATED ALWAYS AS(profile->>'channel') STORED,notification_id TEXT GENERATED ALWAYS AS(profile->>'notificationId') STORED REFERENCES "${schema}".notification_inbox(id) DEFERRABLE INITIALLY DEFERRED,UNIQUE(event_id,recipient_id,channel))`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".enrollment_change_requests(${base},${normal},enrollment_id TEXT GENERATED ALWAYS AS(profile->>'enrollmentId') STORED REFERENCES "${schema}".enrollments(id) DEFERRABLE INITIALLY DEFERRED,class_id TEXT GENERATED ALWAYS AS(profile->>'classId') STORED REFERENCES "${schema}".classes(id) DEFERRABLE INITIALLY DEFERRED,student_id TEXT GENERATED ALWAYS AS(profile->>'studentId') STORED REFERENCES "${schema}".students(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE INDEX IF NOT EXISTS notification_inbox_recipient_idx ON "${schema}".notification_inbox(recipient_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS notification_deliveries_recipient_idx ON "${schema}".notification_deliveries(recipient_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS enrollment_change_requests_enrollment_idx ON "${schema}".enrollment_change_requests(enrollment_id)`);
}

export async function readOperations(client, schema, packed) {
  const result = await client.query(operationsResources.map(key =>
    `SELECT '${key}' AS resource,id,position,profile FROM "${schema}".${tables[key]}`).join(' UNION ALL ') + ' ORDER BY resource,position,id');
  const rows = Object.fromEntries(operationsResources.map(key => [key, []]));
  for (const row of result.rows) {if(keyOf(row.resource,row.profile)!==row.id)throw Error('Inconsistent operations key');rows[row.resource].push(row);}
  const center = packed === undefined ? undefined : {...packed};
  for (const key of operationsResources) {
    const present = packed && Object.hasOwn(packed, key);
    if ((present && (!Array.isArray(packed[key]) || packed[key].length)) || (!present && rows[key].length)) throw Error('Inconsistent relational operations: ' + key);
    if (present) center[key] = rows[key].map(row => row.profile);
  }
  return {center, rows};
}

export async function writeOperations(client, schema, before, after, stored = {}) {
  const removed = {};
  for (const key of operationsResources) {
    const old = records(before, key), next = records(after, key);
    const previous = new Map(old.map(profile => [keyOf(key,profile), profile]));
    const ranks = new Map((stored[key] ?? []).map(row => [row.id, BigInt(row.position)]));
    const positions = allocatePositions(old.map(profile=>({id:keyOf(key,profile)})), next.map(profile=>({id:keyOf(key,profile)})), ranks), ids = new Set(), changed = [];
    next.forEach((profile, index) => {
      const id=keyOf(key,profile);
      if (typeof id !== 'string' || !id || ids.has(id)) throw Error('Invalid or duplicate operations ID: ' + key);
      ids.add(id);
      if (ranks.get(id) !== positions[index] || !isDeepStrictEqual(previous.get(id), profile)) changed.push({id, position: positions[index].toString(), profile});
    });
    removed[key] = [...previous.keys()].filter(id => !ids.has(id));
    if (changed.length) await client.query(`INSERT INTO "${schema}".${tables[key]}(id,position,profile)
      SELECT id,position,profile FROM jsonb_to_recordset($1::jsonb) AS incoming(id text,position bigint,profile jsonb)
      ON CONFLICT(id) DO UPDATE SET position=EXCLUDED.position,profile=EXCLUDED.profile`, [JSON.stringify(changed)]);
  }
  for (const key of [...operationsResources].reverse()) if (removed[key].length) await client.query(
    `DELETE FROM "${schema}".${tables[key]} WHERE id=ANY($1::text[])`, [removed[key]]);
}
