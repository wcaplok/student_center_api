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
