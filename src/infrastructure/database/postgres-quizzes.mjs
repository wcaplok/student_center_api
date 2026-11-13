import {isDeepStrictEqual} from 'node:util';
import {allocatePositions} from './ordered-rows.mjs';

export const quizResources = ['questionBank', 'quizzes', 'quizAttempts'];
const tables = {questionBank: 'study_question_bank', quizzes: 'study_quizzes', quizAttempts: 'study_quiz_attempts'};
const records = (center, key) => {
  if (center && Object.hasOwn(center, key) && !Array.isArray(center[key])) throw Error('Invalid quiz collection: ' + key);
  return center?.[key] ?? [];
};
export const packQuiz = center => center === undefined ? undefined : Object.fromEntries(
  Object.entries(center).map(([key, value]) => [key, quizResources.includes(key) ? [] : value]));

export async function createQuizTables(client, schema) {
  const base = `id TEXT PRIMARY KEY CHECK(length(id)>0), position BIGINT NOT NULL,
    profile JSONB NOT NULL CHECK(jsonb_typeof(profile)='object' AND profile->>'id' IS NOT NULL AND profile->>'id'=id)`;
  // Snapshot source-bank/actor IDs are historical data, not live foreign keys.
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".study_question_bank (${base},
    subject_id TEXT GENERATED ALWAYS AS(profile->>'subjectId') STORED REFERENCES "${schema}".subjects(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".study_quizzes (${base},
    class_id TEXT GENERATED ALWAYS AS(profile->>'classId') STORED REFERENCES "${schema}".classes(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".study_quiz_attempts (${base},
    quiz_id TEXT GENERATED ALWAYS AS(profile->>'quizId') STORED REFERENCES "${schema}".study_quizzes(id) DEFERRABLE INITIALLY DEFERRED,
    student_id TEXT GENERATED ALWAYS AS(profile->>'studentId') STORED REFERENCES "${schema}".students(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE INDEX IF NOT EXISTS study_question_bank_subject_idx ON "${schema}".study_question_bank(subject_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS study_quizzes_class_idx ON "${schema}".study_quizzes(class_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS study_quiz_attempts_student_quiz_idx ON "${schema}".study_quiz_attempts(student_id,quiz_id)`);
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS study_quiz_attempts_open_idx ON "${schema}".study_quiz_attempts(quiz_id,student_id) WHERE COALESCE(profile->>'submittedAt','')=''`);
}

export async function readQuiz(client, schema, packed) {
  const result = await client.query(quizResources.map(key =>
    `SELECT '${key}' AS resource,id,position,profile FROM "${schema}".${tables[key]}`).join(' UNION ALL ') + ' ORDER BY resource,position,id');
  const rows = Object.fromEntries(quizResources.map(key => [key, []]));
  for (const row of result.rows) rows[row.resource].push(row);
  const center = packed === undefined ? undefined : {...packed};
  for (const key of quizResources) {
    const present = packed && Object.hasOwn(packed, key);
    if ((present && (!Array.isArray(packed[key]) || packed[key].length)) || (!present && rows[key].length)) throw Error('Inconsistent relational quiz: ' + key);
    if (present) center[key] = rows[key].map(row => row.profile);
  }
  return {center, rows};
}

export async function writeQuiz(client, schema, before, after, stored = {}) {
  const removed = {};
  for (const key of quizResources) {
    const old = records(before, key), next = records(after, key);
    const previous = new Map(old.map(profile => [profile.id, profile]));
    const ranks = new Map((stored[key] ?? []).map(row => [row.id, BigInt(row.position)]));
    const positions = allocatePositions(old, next, ranks), ids = new Set(), changed = [];
    next.forEach((profile, index) => {
      if (typeof profile?.id !== 'string' || !profile.id || ids.has(profile.id)) throw Error('Invalid or duplicate quiz ID: ' + key);
      ids.add(profile.id);
      if (ranks.get(profile.id) !== positions[index] || !isDeepStrictEqual(previous.get(profile.id), profile)) changed.push({id: profile.id, position: positions[index].toString(), profile});
    });
    removed[key] = [...previous.keys()].filter(id => !ids.has(id));
    if (changed.length) await client.query(`INSERT INTO "${schema}".${tables[key]}(id,position,profile)
      SELECT id,position,profile FROM jsonb_to_recordset($1::jsonb) AS incoming(id text,position bigint,profile jsonb)
      ON CONFLICT(id) DO UPDATE SET position=EXCLUDED.position,profile=EXCLUDED.profile`, [JSON.stringify(changed)]);
  }
  for (const key of [...quizResources].reverse()) if (removed[key].length) await client.query(
    `DELETE FROM "${schema}".${tables[key]} WHERE id=ANY($1::text[])`, [removed[key]]);
}
