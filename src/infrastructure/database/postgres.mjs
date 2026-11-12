import { createIdentityTables, readIdentity, readIdentityForSession, writeIdentity } from './postgres-identity.mjs';
import { prepareStudentSearch, queryStudentList, queryStudentById } from './postgres-student-queries.mjs';
import { createStudentTable, readStudents, writeStudents } from './postgres-students.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { initialState } from './initial-state.mjs';
import pg from 'pg';

export function validateSnapshot(state) {
  if (!state || !Array.isArray(state.users) || !Array.isArray(state.students) ||
      !Array.isArray(state.sessions) || (state.center !== undefined &&
      (!state.center || typeof state.center !== 'object' || Array.isArray(state.center)))) {
    throw new Error('Invalid application database snapshot');
  }
  return state;
}

export function parsePostgresUrl(connectionString) {
  if (!connectionString) throw new Error('Set DATABASE_URL to the PostgreSQL connection string');
  try {
    const url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error();
    return url;
  } catch { throw new Error('Invalid DATABASE_URL. Expected a PostgreSQL connection string'); }
}

export async function openPostgresDatabase({
  connectionString, schema = 'public', production = false, adminPassword, legacyFile,
  initialStateFactory = () => initialState(legacyFile, { production, adminPassword }), requireEmpty = false,
} = {}) {
  parsePostgresUrl(connectionString);
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema) || schema.startsWith('pg_')) throw new Error('Invalid PostgreSQL schema name');
  const table = `"${schema}"."app_state"`;
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000,
    statement_timeout: 15000, idle_in_transaction_session_timeout: 30000 });
  pool.on('error', error => console.error('PostgreSQL idle connection error:', error.code ?? 'unknown'));
  const storage = new AsyncLocalStorage();
  let closing;
  const close = () => closing ??= pool.end();
  const context = () => {
    const current = storage.getStore();
    if (!current) throw new Error('Database access requires a request transaction');
    return current;
  };
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['student-center-init-' + schema]);
    if (schema !== 'public') await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    await client.query(`CREATE TABLE IF NOT EXISTS ${table} (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      revision BIGINT NOT NULL DEFAULT 0,
      payload JSONB NOT NULL CHECK (
        jsonb_typeof(payload) = 'object' AND
        payload ?& ARRAY['users', 'students', 'sessions'] AND
        jsonb_typeof(payload -> 'users') = 'array' AND
        jsonb_typeof(payload -> 'students') = 'array' AND
        jsonb_typeof(payload -> 'sessions') = 'array'
      )
    )`);
    const existing = await client.query(`SELECT id FROM ${table} WHERE id = 1`);
    if (existing.rowCount && requireEmpty) throw new Error('Target database already contains application data. Import was cancelled');
    if (!existing.rowCount) {
      const state = validateSnapshot(await initialStateFactory());
      await client.query(`INSERT INTO ${table} (id, payload) VALUES (1, $1::jsonb)`, [JSON.stringify(state)]);
    }
    await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS storage_version SMALLINT NOT NULL DEFAULT 1`);
    const migration = await client.query(`SELECT payload, storage_version FROM ${table} WHERE id = 1 FOR UPDATE`);
    const row = migration.rows[0];
    if (![1, 2, 3, 4].includes(row.storage_version)) throw new Error('Unsupported PostgreSQL storage version');
    await createStudentTable(client, schema);
    await prepareStudentSearch(client, schema);
    if (row.storage_version === 1) {
      const existingStudents = await client.query(`SELECT id FROM "${schema}".students LIMIT 1`);
      if (existingStudents.rowCount) throw new Error('Student migration target is not empty');
      const state = validateSnapshot(row.payload);
      await writeStudents(client, schema, [], state.students);
      await client.query(`UPDATE ${table} SET payload = jsonb_set(payload, '{students}', '[]'::jsonb), storage_version = 2 WHERE id = 1`);
    }
    if (row.storage_version < 4) {
      await createIdentityTables(client, schema);
      const occupied = await client.query(`SELECT 1 FROM "${schema}".accounts UNION ALL SELECT 1 FROM "${schema}".auth_sessions LIMIT 1`);
      if (occupied.rowCount) throw new Error('Identity migration target is not empty');
      await writeIdentity(client, schema, { users: [], sessions: [] }, validateSnapshot(row.payload));
    } else await readIdentity(client, schema);
    const constraint = await client.query('SELECT 1 FROM pg_constraint WHERE conrelid = $1::regclass AND conname = $2', [table, 'students_extracted']);
    if (row.storage_version !== 4) {
      if (constraint.rowCount) await client.query(`ALTER TABLE ${table} DROP CONSTRAINT students_extracted`);
      await client.query(`UPDATE ${table} SET storage_version = 4, payload = jsonb_set(jsonb_set(payload, '{users}', '[]'::jsonb), '{sessions}', '[]'::jsonb) WHERE id = 1`);
    }
    if (row.storage_version !== 4 || !constraint.rowCount) await client.query(`ALTER TABLE ${table} ADD CONSTRAINT students_extracted CHECK (storage_version = 4 AND payload -> 'students' = '[]'::jsonb AND payload -> 'users' = '[]'::jsonb AND payload -> 'sessions' = '[]'::jsonb)`);
    await client.query('COMMIT');
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    client?.release(); client = undefined;
    await close();
    throw error;
  } finally { client?.release(); }
  return {
    get state() { return context().state; },
    get studentReader() {
      const current = context();
      return current.studentReadsOnly ? {
        list: options => queryStudentList(current.connection, schema, options),
        find: id => queryStudentById(current.connection, schema, id),
      } : undefined;
    },
    save() { if (context().studentReadsOnly || context().identityReadsOnly) throw new Error('Read query transaction cannot write'); context().dirty = true; },
    async run(work, { studentReadsOnly = false, identityReadsOnly = false, sessionKey = null } = {}) {
      if (storage.getStore()) throw new Error('Nested database transactions are not supported');
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        const result = await connection.query(`SELECT payload, storage_version FROM ${table} WHERE id = 1 FOR UPDATE`);
        if (!result.rowCount) throw new Error('Application data is missing');
        if (result.rows[0].storage_version !== 4) throw new Error('Unsupported PostgreSQL storage version');
        const studentRows = studentReadsOnly || identityReadsOnly ? [] : await readStudents(connection, schema, true);
        const students = studentRows.map(row => row.profile);
        const identity = identityReadsOnly ? await readIdentityForSession(connection, schema, sessionKey) : await readIdentity(connection, schema);
        const beforeIdentity = structuredClone(identity);
        const current = { state: validateSnapshot({ ...result.rows[0].payload, students, ...identity }), dirty: false, connection, studentReadsOnly, identityReadsOnly };
        if (studentReadsOnly || identityReadsOnly) Object.defineProperty(current.state, 'students', { get() { throw new Error('Full student hydration is disabled for this query'); } });
        const beforeStudents = structuredClone(students);
        const value = await storage.run(current, work);
        if (current.dirty) {
          validateSnapshot(current.state);
          await writeStudents(connection, schema, beforeStudents, current.state.students, studentRows);
          await writeIdentity(connection, schema, beforeIdentity, current.state);
          await connection.query(`UPDATE ${table} SET payload = $1::jsonb, revision = revision + 1 WHERE id = 1`, [JSON.stringify({ ...current.state, students: [], users: [], sessions: [] })]);
        }
        await connection.query('COMMIT');
        return value;
      } catch (error) {
        await connection.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { connection.release(); }
    },
    close,
  };
}
