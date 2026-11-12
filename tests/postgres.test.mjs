import { initialState } from '../src/infrastructure/database/initial-state.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import pg from 'pg';
import { openDatabase } from '../src/infrastructure/database/sqlite.mjs';
import { createApplication } from '../src/app.mjs';
import { openPostgresDatabase } from '../src/infrastructure/database/postgres.mjs';
import { readSnapshot } from '../src/infrastructure/database/snapshot.mjs';

const enabled = { skip: !process.env.TEST_DATABASE_URL };
async function fixture(t, initialStateFactory = () => ({ users: [], students: [], sessions: [], center: { counter: 0 } })) {
  const schema = 'study_test_' + randomUUID().replaceAll('-', '');
  const options = { connectionString: process.env.TEST_DATABASE_URL, schema, initialStateFactory };
  const db = await openPostgresDatabase(options);
  t.after(async () => {
    await db.close();
    const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    try { await pool.query(`DROP SCHEMA "${schema}" CASCADE`); }
    finally { await pool.end(); }
  });
  return { db, options };
}

test('PostgreSQL rolls back failed mutations and isolates simultaneous request state', enabled, async t => {
  const { db } = await fixture(t);
  await assert.rejects(db.run(() => {
    db.state.center.counter = 99;
    db.save();
    throw new Error('Cancelled mutation');
  }), /Cancelled mutation/);
  assert.equal(await db.run(() => db.state.center.counter), 0);
  await assert.rejects(db.run(() => {
    db.state.users = null;
    db.save();
  }), /Invalid application database snapshot/);
  assert.deepEqual(await db.run(() => db.state.users), []);
  assert.throws(() => db.state, /requires a request transaction/);
});

test('two API instances serialize concurrent PostgreSQL writes without lost updates', enabled, async t => {
  const { db, options } = await fixture(t);
  const other = await openPostgresDatabase(options);
  t.after(() => other.close());
  await Promise.all(Array.from({ length: 10 }, (_, index) => {
    const database = index % 2 ? other : db;
    return database.run(async () => {
      const before = database.state.center.counter;
      await new Promise(resolve => setTimeout(resolve, 5));
      database.state.center.counter = before + 1;
      database.save();
    });
  }));
  assert.equal(await db.run(() => db.state.center.counter), 10);
  assert.equal(await other.run(() => other.state.center.counter), 10);
});

test('SQLite import preserves records and refuses to overwrite existing PostgreSQL data', enabled, async t => {
  const root = fileURLToPath(new URL('../.test-data/', import.meta.url));
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, 'postgres-import-test-'));
  const file = join(directory, 'source.sqlite');
  const source = openDatabase(file);
  source.state.center = { classes: [{ id: 'import-class', name: 'Existing class' }], submissionFiles: [{ id: 'file', base64: 'dGVzdA==' }] };
  source.state.sessions = [{ userId: source.state.users[0].id, key: 'session-hash', expiresAt: Date.now() + 60000 }];
  source.save();
  const expected = structuredClone(source.state);
  source.close();
  t.after(() => { unlinkSync(file); rmdirSync(directory); });
  const { db, options } = await fixture(t, () => readSnapshot(file));
  assert.deepEqual(await db.run(() => db.state), expected);
  await assert.rejects(openPostgresDatabase({ ...options, requireEmpty: true }), /already contains application data/);
  assert.deepEqual(await db.run(() => db.state), expected);
  assert.deepEqual(readSnapshot(file), expected);
});

test('two HTTP APIs share PostgreSQL sessions and report write failure before sending success', enabled, async t => {
  const { db, options } = await fixture(t, () => initialState(null, {}));
  const other = await openPostgresDatabase(options);
  const run = other.run.bind(other);
  other.run = work => run(async () => {
    const result = await work();
    if (result?.message === 'Student created') throw new Error('Simulated transaction failure');
    return result;
  });
  const first = createApplication({ database: db });
  const second = createApplication({ database: other });
  const servers = [first, second];
  try {
    for (const server of servers) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); }
    const request = async (server, path, method = 'GET', input, token) => {
      const result = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        ...(input ? { body: JSON.stringify(input) } : {}),
      });
      return { status: result.status, body: await result.json() };
    };
    const login = await request(first, '/api/auth/login', 'POST', { username: 'admin', password: '123456' });
    const token = login.body.data.token;
    assert.equal((await request(second, '/api/auth/me', 'GET', undefined, token)).status, 200);
    const original = await db.run(() => structuredClone(db.state.students[0]));
    const count = await db.run(() => db.state.students.length);
    const failed = await request(second, '/api/students', 'POST', {
      ...original, studentCode: 'ROLLBACK', email: 'rollback@example.com',
    }, token);
    assert.equal(failed.status, 500);
    assert.equal(await db.run(() => db.state.students.length), count);
    await request(second, '/api/auth/logout', 'POST', {}, token);
    assert.equal((await request(first, '/api/auth/me', 'GET', undefined, token)).status, 401);
  } finally {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await server.databaseClosed;
    }
  }
});

async function legacyFixture(t, state) {
  const schema = 'migration_' + randomUUID().replaceAll('-', '');
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  t.after(async () => { try { await client.query(`DROP SCHEMA "${schema}" CASCADE`); } finally { await client.end(); } });
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`CREATE TABLE "${schema}".app_state (id SMALLINT PRIMARY KEY, revision BIGINT NOT NULL DEFAULT 0, payload JSONB NOT NULL)`);
  await client.query(`INSERT INTO "${schema}".app_state (id, payload) VALUES (1, $1)`, [JSON.stringify(state)]);
  return { client, schema, options: { connectionString: process.env.TEST_DATABASE_URL, schema } };
}

test('student migration preserves legacy snapshots, ordering and backup data; row changes and failures are atomic', enabled, async t => {
  const original = initialState(null, {});
  original.students[0].customLegacy = { retained: true };
  original.center = { history: [{ studentId: original.students[0].id }], counter: 0 };
  original.sessions = [{ userId: original.users[0].id, key: 'legacy-key', expiresAt: Date.now() + 60000 }];
  const { client, schema, options } = await legacyFixture(t, original);
  const legacyReader = await import('../src/infrastructure/database/postgres-students.mjs');
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.deepEqual(await legacyReader.readPostgresSnapshot(client, schema), original);
  await client.query('COMMIT');
  const db = await openPostgresDatabase(options);
  t.after(() => db.close());
  assert.deepEqual(await db.run(() => db.state), original);
  const stored = (await client.query(`SELECT payload, storage_version FROM "${schema}".app_state`)).rows[0];
  assert.equal(stored.storage_version, 2); assert.deepEqual(stored.payload.students, []);
  assert.equal((await client.query(`SELECT count(*) FROM "${schema}".students`)).rows[0].count, '8');
  const { readPostgresSnapshot } = await import('../src/infrastructure/database/postgres-students.mjs');
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.deepEqual(await readPostgresSnapshot(client, schema), original);
  await client.query('COMMIT');
  await assert.rejects(db.run(() => {
    db.state.students[1].email = db.state.students[0].email.toUpperCase();
    db.state.center.counter = 99; db.save();
  }), error => error.code === '23505');
  assert.deepEqual(await db.run(() => db.state), original);
  const expected = structuredClone(original);
  expected.students.shift(); expected.students.reverse(); expected.students[0].notes = 'Persisted edit';
  await db.run(() => { db.state.students = structuredClone(expected.students); db.save(); });
  await db.close();
  const reopened = await openPostgresDatabase(options);
  try { assert.deepEqual(await reopened.run(() => reopened.state), expected); }
  finally { await reopened.close(); }
});

test('invalid legacy duplicates roll back student migration without changing the source', enabled, async t => {
  const original = initialState(null, {});
  original.students[1].studentCode = original.students[0].studentCode;
  const { client, schema, options } = await legacyFixture(t, original);
  await assert.rejects(openPostgresDatabase(options), error => error.code === '23505');
  assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload, original);
  assert.equal((await client.query('SELECT to_regclass($1) AS name', [`"${schema}".students`])).rows[0].name, null);
  assert.equal((await client.query('SELECT count(*) FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 AND column_name=$3', [schema, 'app_state', 'storage_version'])).rows[0].count, '0');
});

test('repeatable-read backup keeps student rows consistent with metadata during a concurrent commit', enabled, async t => {
  const original = initialState(null, {});
  original.center = { counter: 0 };
  const { db, options } = await fixture(t, () => original);
  const client = new pg.Client({ connectionString: options.connectionString });
  await client.connect();
  const query = client.query.bind(client);
  try {
    const before = (await query(`SELECT id, xmin::text AS version FROM "${options.schema}".students ORDER BY id`)).rows;
    await db.run(() => { db.state.center.counter = 1; db.save(); });
    assert.deepEqual((await query(`SELECT id, xmin::text AS version FROM "${options.schema}".students ORDER BY id`)).rows, before);
    const expected = structuredClone(original); expected.center.counter = 1;
    await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    client.query = async (...args) => {
      const result = await query(...args);
      if (args[0].includes('to_jsonb(app_state)')) await db.run(() => {
        db.state.center.counter = 2; db.state.students[0].notes = 'Committed during backup'; db.save();
      });
      return result;
    };
    const { readPostgresSnapshot } = await import('../src/infrastructure/database/postgres-students.mjs');
    assert.deepEqual(await readPostgresSnapshot(client, options.schema), expected);
    await query('COMMIT');
    assert.equal(await db.run(() => db.state.center.counter), 2);
    assert.equal(await db.run(() => db.state.students[0].notes), 'Committed during backup');
  } finally { await query('ROLLBACK'); await client.end(); }
});

test('prepending and inserting students preserve existing row versions and exact list order', enabled, async t => {
  const original = initialState(null, {});
  const { db, options } = await fixture(t, () => original);
  const client = new pg.Client({ connectionString: options.connectionString });
  await client.connect();
  try {
    const versions = async () => (await client.query(`SELECT id, xmin::text AS version FROM "${options.schema}".students WHERE id LIKE 'student-%' ORDER BY id`)).rows;
    const before = await versions();
    const expected = structuredClone(original.students);
    expected.unshift({ ...expected[0], id: 'prepended', studentCode: 'PREPEND', email: 'prepend@example.invalid' });
    expected.splice(4, 0, { ...expected[0], id: 'inserted', studentCode: 'INSERT', email: 'insert@example.invalid' });
    await db.run(() => { db.state.students = structuredClone(expected); db.save(); });
    assert.deepEqual(await versions(), before);
    assert.deepEqual(await db.run(() => db.state.students), expected);
  } finally { await client.end(); }
});
