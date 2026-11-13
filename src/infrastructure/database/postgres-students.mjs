import {readOperations} from './postgres-operations.mjs';
import {readQuiz} from './postgres-quizzes.mjs';
import {readHomework} from './postgres-homework.mjs';
import {readBilling} from './postgres-billing.mjs';
import { readFinance } from './postgres-finance.mjs';
import { readWorkflows } from './postgres-workflows.mjs';
import { readCenter, legacyCenterResources } from './postgres-center.mjs';
import { allocatePositions } from './ordered-rows.mjs';
import { readIdentity } from './postgres-identity.mjs';
import { studentSearchValues } from './postgres-student-queries.mjs';
import { isDeepStrictEqual } from 'node:util';
// Transitional relational student store. Other domains still use app_state.
// schema is validated by the PostgreSQL adapter before these helpers are called.
export async function createStudentTable(client, schema) {
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".students (
    id TEXT PRIMARY KEY CHECK (length(id) > 0),
    position BIGINT NOT NULL,
    profile JSONB NOT NULL CHECK (jsonb_typeof(profile) = 'object' AND profile ->> 'id' IS NOT NULL AND profile ->> 'id' = id),
    student_code TEXT GENERATED ALWAYS AS (profile ->> 'studentCode') STORED UNIQUE,
    email_lower TEXT GENERATED ALWAYS AS (lower(profile ->> 'email')) STORED UNIQUE
  )`);
}

export async function readStudents(client, schema, withPositions = false) {
  const result = await client.query(`SELECT profile, position FROM "${schema}".students ORDER BY position, id`);
  return withPositions ? result.rows : result.rows.map(row => row.profile);
}

export async function writeStudents(client, schema, before, after, storedRows = []) {
  const ranks = new Map(storedRows.map(row => [row.profile.id, BigInt(row.position)]));
  const previous = new Map(before.map(profile => [profile.id, { profile, position: ranks.get(profile.id) }]));
  const positions = allocatePositions(before, after, ranks);
  const ids = new Set();
  const changes = [];
  after.forEach((profile, index) => {
    const position = positions[index];
    if (!profile || typeof profile.id !== 'string' || !profile.id || ids.has(profile.id)) throw Error('Invalid or duplicate student ID in application data');
    ids.add(profile.id);
    const old = previous.get(profile.id);
    if (!old || old.position !== position || !isDeepStrictEqual(old.profile, profile)) changes.push({ id: profile.id, position: position.toString(), profile, search_values: studentSearchValues(profile) });
  });
  const removed = before.filter(profile => !ids.has(profile.id)).map(profile => profile.id);
  if (removed.length) await client.query(`DELETE FROM "${schema}".students WHERE id = ANY($1::text[])`, [removed]);
  if (changes.length) await client.query(`INSERT INTO "${schema}".students (id, position, profile, search_values)
    SELECT id, position, profile, search_values FROM jsonb_to_recordset($1::jsonb) AS incoming(id text, position bigint, profile jsonb, search_values jsonb)
    ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, profile = EXCLUDED.profile, search_values = EXCLUDED.search_values`, [JSON.stringify(changes)]);
}

// Caller owns a transaction. Repeatable-read is required for standalone backups.
export async function readPostgresSnapshot(client, schema = 'public') {
  const result = await client.query(`SELECT payload, to_jsonb(app_state) ->> 'storage_version' AS storage_version FROM "${schema}".app_state WHERE id = 1`);
  if (!result.rows.length) throw Error('No application data');
  const row = result.rows[0];
  const version = Number(row.storage_version || 1);
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].includes(version)) throw Error('Unsupported PostgreSQL storage version');
  if (version >= 2) row.payload.students = await readStudents(client, schema);
  if (version >= 4) Object.assign(row.payload, await readIdentity(client, schema));
  if (version >= 5) { const result = await readCenter(client, schema, row.payload.center, version === 5 ? legacyCenterResources : undefined); if (Object.hasOwn(row.payload, 'center')) row.payload.center = result.center; }
  if(version>=7){const result=await readWorkflows(client,schema,row.payload.center);if(Object.hasOwn(row.payload,'center'))row.payload.center=result.center;}
  if(version>=8){const result=await readFinance(client,schema,row.payload.center);if(Object.hasOwn(row.payload,'center'))row.payload.center=result.center;}
  if(version>=9){const result=await readBilling(client,schema,row.payload.center);if(Object.hasOwn(row.payload,'center'))row.payload.center=result.center;}
  if(version>=10){const result=await readHomework(client,schema,row.payload.center);if(Object.hasOwn(row.payload,'center'))row.payload.center=result.center;}
  if(version>=11){const result=await readQuiz(client,schema,row.payload.center);if(Object.hasOwn(row.payload,'center'))row.payload.center=result.center;}
  if(version>=12){const result=await readOperations(client,schema,row.payload.center);if(Object.hasOwn(row.payload,'center'))row.payload.center=result.center;}
  return row.payload;
}
