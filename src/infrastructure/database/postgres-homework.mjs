import {isDeepStrictEqual} from 'node:util';
import {allocatePositions} from './ordered-rows.mjs';

export const homeworkResources = ['assignments', 'submissions', 'submissionFiles'];
const tables = {assignments: 'study_assignments', submissions: 'study_submissions', submissionFiles: 'study_submission_files'};
const records = (center, key) => {
  if (center && Object.hasOwn(center, key) && !Array.isArray(center[key])) throw Error('Invalid homework collection: ' + key);
  return center?.[key] ?? [];
};
export const packHomework = center => center === undefined ? undefined : Object.fromEntries(
  Object.entries(center).map(([key, value]) => [key, homeworkResources.includes(key) ? [] : value]));

export async function createHomeworkTables(client, schema) {
  const base = `id TEXT PRIMARY KEY CHECK(length(id)>0), position BIGINT NOT NULL,
    profile JSONB NOT NULL CHECK(jsonb_typeof(profile)='object' AND profile->>'id' IS NOT NULL AND profile->>'id'=id)`;
  // Nullable links preserve legacy metadata-only records; canonical writes require ownership in the business handler.
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".study_assignments (${base},
    class_id TEXT GENERATED ALWAYS AS(profile->>'classId') STORED REFERENCES "${schema}".classes(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".study_submissions (${base},
    assignment_id TEXT GENERATED ALWAYS AS(profile->>'assignmentId') STORED REFERENCES "${schema}".study_assignments(id) DEFERRABLE INITIALLY DEFERRED,
    student_id TEXT GENERATED ALWAYS AS(profile->>'studentId') STORED REFERENCES "${schema}".students(id) DEFERRABLE INITIALLY DEFERRED,
    UNIQUE(assignment_id,student_id))`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".study_submission_files (${base},
    submission_id TEXT GENERATED ALWAYS AS(profile->>'submissionId') STORED REFERENCES "${schema}".study_submissions(id) DEFERRABLE INITIALLY DEFERRED)`);
  await client.query(`CREATE INDEX IF NOT EXISTS study_assignments_class_idx ON "${schema}".study_assignments(class_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS study_submissions_student_idx ON "${schema}".study_submissions(student_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS study_submission_files_owner_idx ON "${schema}".study_submission_files(submission_id)`);
}

export async function readHomework(client, schema, packed) {
  const result = await client.query(homeworkResources.map(key =>
    `SELECT '${key}' AS resource,id,position,profile FROM "${schema}".${tables[key]}`).join(' UNION ALL ') + ' ORDER BY resource,position,id');
  const rows = Object.fromEntries(homeworkResources.map(key => [key, []]));
  for (const row of result.rows) rows[row.resource].push(row);
  const center = packed === undefined ? undefined : {...packed};
  for (const key of homeworkResources) {
    const present = packed && Object.hasOwn(packed, key);
    if ((present && (!Array.isArray(packed[key]) || packed[key].length)) || (!present && rows[key].length)) throw Error('Inconsistent relational homework: ' + key);
    if (present) center[key] = rows[key].map(row => row.profile);
  }
  return {center, rows};
}

export async function writeHomework(client, schema, before, after, stored = {}) {
  const files = new Map(records(after, 'submissionFiles').map(file => [file.id, file]));
  for (const root of records(after, 'submissions')) {
    const versions = root.versions ?? [];
    if (!Array.isArray(versions)) throw Error('Invalid submission versions');
    const versionIds = new Set(), requestIds = new Set();
    for (const version of versions) {
      for (const [key, seen] of [['id', versionIds], ['requestId', requestIds]]) {
        if (version[key] !== undefined && (typeof version[key] !== 'string' || !version[key] || seen.has(version[key]))) throw Error('Invalid or duplicate submission version ' + key);
        seen.add(version[key]);
      }
    }
    for (const answer of [...versions, ...(root.draft ? [root.draft] : [])]) {
      if (!Array.isArray(answer.fileIds) || new Set(answer.fileIds).size !== answer.fileIds.length ||
        answer.fileIds.some(id => !files.has(id) || files.get(id).submissionId !== root.id)) throw Error('Invalid submission file ownership');
    }
  }
  const removed = {};
  for (const key of homeworkResources) {
    const old = records(before, key), next = records(after, key);
    const previous = new Map(old.map(profile => [profile.id, profile]));
    const ranks = new Map((stored[key] ?? []).map(row => [row.id, BigInt(row.position)]));
    const positions = allocatePositions(old, next, ranks), ids = new Set(), changed = [];
    next.forEach((profile, index) => {
      if (typeof profile?.id !== 'string' || !profile.id || ids.has(profile.id)) throw Error('Invalid or duplicate homework ID: ' + key);
      ids.add(profile.id);
      if (ranks.get(profile.id) !== positions[index] || !isDeepStrictEqual(previous.get(profile.id), profile)) changed.push({id: profile.id, position: positions[index].toString(), profile});
    });
    removed[key] = [...previous.keys()].filter(id => !ids.has(id));
    if (changed.length) await client.query(`INSERT INTO "${schema}".${tables[key]}(id,position,profile)
      SELECT id,position,profile FROM jsonb_to_recordset($1::jsonb) AS incoming(id text,position bigint,profile jsonb)
      ON CONFLICT(id) DO UPDATE SET position=EXCLUDED.position,profile=EXCLUDED.profile`, [JSON.stringify(changed)]);
  }
  for (const key of [...homeworkResources].reverse()) if (removed[key].length) await client.query(
    `DELETE FROM "${schema}".${tables[key]} WHERE id=ANY($1::text[])`, [removed[key]]);
}
