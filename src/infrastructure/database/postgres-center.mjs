import { isDeepStrictEqual } from 'node:util';
import { allocatePositions } from './ordered-rows.mjs';

export const centerResources = ['branches', 'classes', 'enrollments'];
const records = (center, key) => {
  if (center && Object.hasOwn(center, key) && !Array.isArray(center[key])) throw Error('Invalid center collection: ' + key);
  return center?.[key] ?? [];
};
export const packCenter = center => center === undefined ? undefined : Object.fromEntries(Object.entries(center).map(([key, value]) => [key, centerResources.includes(key) ? [] : value]));

export async function createCenterTables(client, schema) {
  const base = `id TEXT PRIMARY KEY CHECK (length(id)>0), position BIGINT NOT NULL,
    profile JSONB NOT NULL CHECK (jsonb_typeof(profile)='object' AND profile ->> 'id' IS NOT NULL AND profile ->> 'id'=id)`;
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".branches (${base})`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".classes (${base},
    branch_id TEXT GENERATED ALWAYS AS (profile ->> 'branchId') STORED REFERENCES "${schema}".branches(id) DEFERRABLE INITIALLY DEFERRED,
    teacher_id TEXT GENERATED ALWAYS AS (profile ->> 'teacherId') STORED REFERENCES "${schema}".accounts(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".enrollments (${base},
    class_id TEXT GENERATED ALWAYS AS (profile ->> 'classId') STORED NOT NULL REFERENCES "${schema}".classes(id) DEFERRABLE INITIALLY DEFERRED,
    student_id TEXT GENERATED ALWAYS AS (profile ->> 'studentId') STORED NOT NULL REFERENCES "${schema}".students(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE INDEX IF NOT EXISTS classes_branch_idx ON "${schema}".classes(branch_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS classes_teacher_idx ON "${schema}".classes(teacher_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS enrollments_class_student_idx ON "${schema}".enrollments(class_id, student_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS enrollments_student_idx ON "${schema}".enrollments(student_id)`);
}

export async function readCenter(client, schema, packed) {
  const result = await client.query(centerResources.map(key => `SELECT '${key}' AS resource, id, position, profile FROM "${schema}"."${key}"`).join(' UNION ALL ') + ' ORDER BY resource, position, id');
  const rows = Object.fromEntries(centerResources.map(key => [key, []]));
  for (const row of result.rows) rows[row.resource].push(row);
  const center = packed === undefined ? undefined : { ...packed };
  for (const key of centerResources) {
    const present = packed && Object.hasOwn(packed, key);
    if ((present && (!Array.isArray(packed[key]) || packed[key].length)) || (!present && rows[key].length)) throw Error('Inconsistent relational center collection: ' + key);
    if (present) center[key] = rows[key].map(row => row.profile);
  }
  return { center, rows };
}

export async function writeCenter(client, schema, before, after, stored = {}) {
  const removed = {};
  for (const key of centerResources) {
    const previous = new Map(records(before, key).map(profile => [profile.id, profile]));
    const rows = records(after, key);
    const positions = allocatePositions(records(before, key), rows, new Map((stored[key] || []).map(row => [row.id, BigInt(row.position)])));
    const oldPositions = new Map((stored[key] || []).map(row => [row.id, BigInt(row.position)]));
    const ids = new Set(), changed = [];
    rows.forEach((profile, index) => {
      if (typeof profile?.id !== 'string' || !profile.id || ids.has(profile.id)) throw Error('Invalid or duplicate center ID: ' + key);
      ids.add(profile.id);
      if (oldPositions.get(profile.id) !== positions[index] || !isDeepStrictEqual(previous.get(profile.id), profile)) changed.push({ id: profile.id, position: positions[index].toString(), profile });
    });
    removed[key] = [...previous.keys()].filter(id => !ids.has(id));
    if (changed.length) await client.query(`INSERT INTO "${schema}"."${key}" (id, position, profile)
      SELECT id, position, profile FROM jsonb_to_recordset($1::jsonb) AS incoming(id text, position bigint, profile jsonb)
      ON CONFLICT (id) DO UPDATE SET position=EXCLUDED.position, profile=EXCLUDED.profile`, [JSON.stringify(changed)]);
  }
  for (const key of [...centerResources].reverse()) if (removed[key].length) await client.query(`DELETE FROM "${schema}"."${key}" WHERE id=ANY($1::text[])`, [removed[key]]);
}
