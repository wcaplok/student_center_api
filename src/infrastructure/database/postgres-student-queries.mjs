// Same normalization is used on write/backfill, independent of PostgreSQL locale.
export const studentSearchValues = profile => ['studentCode', 'fullName', 'email', 'className'].map(key => String(profile[key] ?? '').toLowerCase());

export async function prepareStudentSearch(client, schema) {
  await client.query(`ALTER TABLE "${schema}".students ADD COLUMN IF NOT EXISTS search_values JSONB`);
  const pending = await client.query(`SELECT id, profile FROM "${schema}".students WHERE search_values IS NULL`);
  if (pending.rows.length) await client.query(`UPDATE "${schema}".students AS target SET search_values = source.search_values
    FROM jsonb_to_recordset($1::jsonb) AS source(id text, search_values jsonb) WHERE target.id = source.id`,
  [JSON.stringify(pending.rows.map(row => ({ id: row.id, search_values: studentSearchValues(row.profile) })))]);
  await client.query(`ALTER TABLE "${schema}".students ALTER COLUMN search_values SET NOT NULL`);
  await client.query(`CREATE INDEX IF NOT EXISTS students_order_idx ON "${schema}".students (position, id)`);
}

export async function queryStudentList(client, schema, { scopeIds, search, status, major, current, pageSize }) {
  const result = await client.query(`WITH visible AS MATERIALIZED (
    SELECT id, position, profile, search_values FROM "${schema}".students
    WHERE ($1::text[] IS NULL OR id = ANY($1::text[]))
  ), filtered AS MATERIALIZED (
    SELECT id, position, profile FROM visible
    WHERE ($2::text = '' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(search_values) AS fields(value) WHERE strpos(value, $2) > 0))
      AND ($3::text = '' OR profile ->> 'status' = $3)
      AND ($4::text = '' OR profile ->> 'major' = $4)
  ) SELECT
    (SELECT count(*) FROM filtered) AS total,
    COALESCE((SELECT jsonb_agg(page.profile ORDER BY page.position, page.id) FROM (
      SELECT profile, position, id FROM filtered ORDER BY position, id LIMIT $5 OFFSET $6
    ) AS page), '[]'::jsonb) AS list,
    COALESCE((SELECT jsonb_agg(value ORDER BY value COLLATE "C" NULLS LAST) FROM (
      SELECT DISTINCT profile ->> 'major' AS value FROM visible
    ) AS majors), '[]'::jsonb) AS majors`, [scopeIds, search, status, major, pageSize, String((current - 1) * pageSize)]);
  return { list: result.rows[0].list, total: Number(result.rows[0].total), current, pageSize, majors: result.rows[0].majors.sort() };
}

export async function queryStudentById(client, schema, id) {
  const result = await client.query(`SELECT profile FROM "${schema}".students WHERE id = $1`, [id]);
  return result.rows[0]?.profile;
}
