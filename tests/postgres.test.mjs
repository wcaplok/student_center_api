import {canReadSubmissionFile} from '../src/modules/study/policy.mjs';
import { tmpdir } from 'node:os';
import { initialState } from '../src/infrastructure/database/initial-state.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, unlinkSync, rmdirSync, rmSync } from 'node:fs';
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
  assert.equal(stored.storage_version, 12); assert.deepEqual(stored.payload.students, []);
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

test('SQL student reads match SQLite for six roles, Unicode, literal search and pagination without hydration', enabled, async t => {
  const seed = initialState(null, {});
  seed.students[0].fullName = 'NGUYỄN MINH %_ÁNH';
  seed.students[0].major = 'Z%_'; seed.students[2].major = 'á';
  const teacher = seed.users.find(user => user.role === 'teacher');
  seed.users.push(
    { ...teacher, id: 'manager-a', username: 'manager', role: 'manager', branchIds: ['a'] },
    { ...teacher, id: 'assistant-a', username: 'assistant', role: 'assistant', classIds: ['class-a'] },
    { ...teacher, id: 'parent-a', username: 'parent', role: 'parent', studentIds: ['student-1', 'student-3'] },
  );
  seed.center = { branches: [{ id: 'a' }, { id: 'b' }], classes: [{ id: 'class-a', branchId: 'a', teacherId: teacher.id }, { id: 'class-b', branchId: 'b' }], enrollments: [
    { id: 'enrollment-a', studentId: 'student-1', classId: 'class-a', active: true },
    { id: 'enrollment-b', studentId: 'student-2', classId: 'class-b', active: true },
    { id: 'enrollment-c', studentId: 'student-3', classId: 'class-a', active: false },
  ] };
  const { db } = await fixture(t, () => structuredClone(seed));
  let optimized = 0;
  const run = db.run.bind(db);
  db.run = (work, options) => run(() => {
    if (options?.studentReadsOnly) { optimized++; assert.throws(() => db.state.students, /hydration is disabled/); }
    return work();
  }, options);
  const directory = mkdtempSync(join(tmpdir(), 'student-query-parity-'));
  const sqlite = openDatabase(join(directory, 'database.sqlite'));
  Object.assign(sqlite.state, structuredClone(seed)); sqlite.save();
  const servers = [createApplication({ database: db }), createApplication({ database: sqlite })];
  try {
    for (const server of servers) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); }
    const request = async (server, path, token, input) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: input ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, ...(input ? { body: JSON.stringify(input) } : {}) });
      return { status: response.status, body: await response.json() };
    };
    const queries = ['', '?pageSize=2&current=2', '?current=9999', '?search=nguyễn', '?search=%25', '?search=_', '?search=' + encodeURIComponent("' OR 1=1 --"), '?major=' + encodeURIComponent('á'), '?status=active&pageSize=2', '?search=missing&current=2', '?current=Infinity&pageSize=Infinity', '?studentIds=student-2&branchId=b&role=admin'];
    const totals = { admin: 8, teacher: 8, manager: 1, assistant: 1, parent: 2 };
    for (const role of ['admin', 'teacher', 'manager', 'assistant', 'parent', 'student']) {
      const tokens = [];
      for (const server of servers) tokens.push((await request(server, '/api/auth/login', undefined, { username: role, password: '123456' })).body.data.token);
      for (const query of queries) {
        const actual = await request(servers[0], '/api/students' + query, tokens[0]);
        assert.deepEqual(actual, await request(servers[1], '/api/students' + query, tokens[1]), `${role}: ${query}`);
        if (!query) {
          assert.equal(actual.status, role === 'student' ? 403 : 200);
          if (role !== 'student') assert.equal(actual.body.data.total, totals[role]);
        }
      }
      for (const path of ['/api/students/me?studentId=student-2', '/api/students/student-1', '/api/students/student-2', '/api/students/missing']) {
        assert.deepEqual(await request(servers[0], path, tokens[0]), await request(servers[1], path, tokens[1]), `${role}: ${path}`);
      }
    }
    assert.equal(optimized, 96);
    await assert.rejects(db.run(() => db.save(), { studentReadsOnly: true }), /cannot write/);
  } finally {
    for (const server of servers) { server.closeAllConnections(); server.close(); await server.databaseClosed; }
    rmSync(directory, { recursive: true, force: true });
  }
});

test('storage v2 upgrades search metadata atomically without changing portable profile data', enabled, async t => {
  const seed = initialState(null, {}); seed.students[0].fullName = 'NGUYỄN ÁNH';
  const { db, options } = await fixture(t, () => seed);
  await db.close();
  const client = new pg.Client({ connectionString: options.connectionString }); await client.connect();
  try {
    // Recreate the previously released v2 layout, including its extraction guard.
    await client.query('BEGIN');
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS quizzes_extracted`);
    for(const name of ['study_quiz_attempts','study_quizzes','study_question_bank']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS homework_extracted`);
    for(const name of ['study_submission_files','study_submissions','study_assignments']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS billing_extracted`);
    await client.query(`DROP TABLE "${options.schema}".tuition_run_charges`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP CONSTRAINT tuition_charge_run_fk`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP COLUMN billing_run_id`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_runs`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_plans`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS finance_extracted`);
    for(const table of['tuition_audit','tuition_refunds','tuition_adjustments','tuition_payments','tuition_charges'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS workflows_extracted`);
    for(const table of ['makeup_bookings','leave_requests','attendance_records'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    await client.query(`DROP TABLE "${options.schema}".class_sessions`);
    await client.query(`DROP TABLE "${options.schema}".enrollments`);
    await client.query(`DROP TABLE "${options.schema}".classes`);
    await client.query(`DROP TABLE "${options.schema}".rooms`);
    await client.query(`DROP TABLE "${options.schema}".courses`);
    await client.query(`DROP TABLE "${options.schema}".subjects`);
    await client.query(`DROP TABLE "${options.schema}".branches`);
    await client.query(`DROP TABLE "${options.schema}".auth_sessions`);
    await client.query(`DROP TABLE "${options.schema}".accounts`);
    await client.query(`UPDATE "${options.schema}".app_state SET storage_version = 2, payload = $1::jsonb`, [JSON.stringify({ ...seed, students: [] })]);
    await client.query(`ALTER TABLE "${options.schema}".app_state ADD CONSTRAINT students_extracted CHECK (storage_version=2 AND payload -> 'students' = '[]'::jsonb)`);
    await client.query(`ALTER TABLE "${options.schema}".students DROP COLUMN search_values`);
    await client.query('COMMIT');
    const upgraded = await openPostgresDatabase(options);
    try {
      assert.deepEqual(await upgraded.run(() => upgraded.state), seed);
      const result = await upgraded.run(() => upgraded.studentReader.list({ scopeIds: null, search: 'nguyễn', status: '', major: '', current: 1, pageSize: 10 }), { studentReadsOnly: true });
      assert.equal(result.total, 1); assert.equal(result.list[0].id, 'student-1');
      assert.equal((await client.query(`SELECT storage_version FROM "${options.schema}".app_state`)).rows[0].storage_version, 12);
    } finally { await upgraded.close(); }
  } finally { await client.end(); }
});

test('v3 identity extraction preserves sessions, guards constraints and revokes a migrated login across APIs', enabled, async t => {
  const seed = initialState(null, {});
  const admin = seed.users.find(user => user.role === 'admin');
  const teacher = seed.users.find(user => user.role === 'teacher');
  const token = 'a'.repeat(64), teacherToken = 'b'.repeat(64);
  const digest = value => createHash('sha256').update(value).digest('hex');
  seed.sessions = [{ key: digest(token), userId: admin.id, expiresAt: Date.now() + 600000 }, { key: digest(teacherToken), userId: teacher.id, expiresAt: Date.now() + 600000 }];
  seed.center = { counter: 0 };
  const { db, options } = await fixture(t, () => structuredClone(seed));
  await db.close();
  const client = new pg.Client({ connectionString: options.connectionString }); await client.connect();
  const servers = [];
  try {
    await client.query('BEGIN');
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS quizzes_extracted`);
    for(const name of ['study_quiz_attempts','study_quizzes','study_question_bank']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS homework_extracted`);
    for(const name of ['study_submission_files','study_submissions','study_assignments']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS billing_extracted`);
    await client.query(`DROP TABLE "${options.schema}".tuition_run_charges`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP CONSTRAINT tuition_charge_run_fk`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP COLUMN billing_run_id`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_runs`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_plans`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS finance_extracted`);
    for(const table of['tuition_audit','tuition_refunds','tuition_adjustments','tuition_payments','tuition_charges'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS workflows_extracted`);
    for(const table of ['makeup_bookings','leave_requests','attendance_records'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    await client.query(`DROP TABLE "${options.schema}".class_sessions`);
    await client.query(`DROP TABLE "${options.schema}".enrollments`);
    await client.query(`DROP TABLE "${options.schema}".classes`);
    await client.query(`DROP TABLE "${options.schema}".rooms`);
    await client.query(`DROP TABLE "${options.schema}".courses`);
    await client.query(`DROP TABLE "${options.schema}".subjects`);
    await client.query(`DROP TABLE "${options.schema}".branches`);
    await client.query(`DROP TABLE "${options.schema}".auth_sessions`);
    await client.query(`DROP TABLE "${options.schema}".accounts`);
    await client.query(`UPDATE "${options.schema}".app_state SET storage_version=3, payload=$1::jsonb`, [JSON.stringify({ ...seed, students: [] })]);
    await client.query(`ALTER TABLE "${options.schema}".app_state ADD CONSTRAINT students_extracted CHECK (storage_version=3 AND payload -> 'students'='[]'::jsonb)`);
    await client.query('COMMIT');
    const migrated = await openPostgresDatabase(options);
    const other = await openPostgresDatabase(options);
    try {
      assert.deepEqual(await migrated.run(() => migrated.state), seed);
      const raw = (await client.query(`SELECT payload,storage_version FROM "${options.schema}".app_state`)).rows[0];
      assert.equal(raw.storage_version, 12); assert.deepEqual(raw.payload.users, []); assert.deepEqual(raw.payload.sessions, []);
      const persisted = (await client.query(`SELECT key, user_id, expires_at, profile FROM "${options.schema}".auth_sessions ORDER BY position`)).rows;
      assert.deepEqual(persisted.map(row => row.profile), seed.sessions);
      assert.ok(!JSON.stringify(persisted).includes(token));
      await assert.rejects(migrated.run(() => { migrated.state.users[1].username = 'ADMIN'; migrated.state.students[0].notes = 'Must roll back'; migrated.save(); }), error => error.code === '23505');
      assert.deepEqual(await migrated.run(() => migrated.state), seed);
      await assert.rejects(migrated.run(() => { migrated.state.users = migrated.state.users.filter(user => user.id !== teacher.id); migrated.state.center.counter = 99; migrated.save(); }), error => error.code === '23503');
      assert.deepEqual(await migrated.run(() => migrated.state), seed);
      for (const database of [migrated, other]) {
        const server = createApplication({ database }); servers.push(server);
        server.listen(0, '127.0.0.1'); await once(server, 'listening');
      }
      const request = (index, path, input, authToken = token) => fetch(`http://127.0.0.1:${servers[index].address().port}${path}`, { method: input ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + authToken, 'content-type': 'application/json' }, ...(input ? { body: JSON.stringify(input) } : {}) });
      assert.equal((await request(0, '/api/auth/me')).status, 200);
      assert.equal((await request(1, '/api/auth/me', undefined, teacherToken)).status, 200);
      assert.equal((await request(1, '/api/auth/change-password', { oldPassword: '123456', newPassword: 'new-qa-password' })).status, 200);
      assert.equal((await request(0, '/api/auth/me')).status, 401);
      assert.equal((await request(0, '/api/auth/me', undefined, teacherToken)).status, 200);
      assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".auth_sessions WHERE user_id=$1`, [admin.id])).rows[0].count, '0');
      assert.equal((await request(1, '/api/auth/logout', {}, teacherToken)).status, 200);
      assert.equal((await request(0, '/api/auth/me', undefined, teacherToken)).status, 401);
    } finally {
      for (const server of servers) { server.closeAllConnections(); server.close(); await server.databaseClosed; }
      await migrated.close(); await other.close();
    }
  } finally { await client.end(); }
});

test('invalid legacy identities abort migration without changing the original snapshot', enabled, async t => {
  for (const scenario of ['username', 'orphan-session', 'duplicate-session']) {
    await t.test(scenario, async child => {
      const original = initialState(null, {});
      if (scenario === 'username') original.users[1].username = 'ADMIN';
      else {
        original.sessions = [{ key: 'synthetic-hash', userId: scenario === 'orphan-session' ? 'missing-account' : original.users[0].id, expiresAt: Date.now() + 60000 }];
        if (scenario === 'duplicate-session') original.sessions.push({ ...original.sessions[0] });
      }
      const { client, schema, options } = await legacyFixture(child, original);
      await assert.rejects(openPostgresDatabase(options));
      assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload, original);
      assert.equal((await client.query('SELECT to_regclass($1) AS name', [`"${schema}".accounts`])).rows[0].name, null);
      assert.equal((await client.query('SELECT to_regclass($1) AS name', [`"${schema}".auth_sessions`])).rows[0].name, null);
    });
  }
});

test('indexed session reads hydrate only the matching identity and observe expiry, disable, role changes and revocation', enabled, async t => {
  const seed = initialState(null, {});
  const admin = seed.users.find(user => user.role === 'admin');
  const student = seed.users.find(user => user.role === 'student');
  const template = seed.users.find(user => user.role === 'teacher');
  const digest = value => createHash('sha256').update(value).digest('hex');
  const token = 'a'.repeat(64), studentToken = 'b'.repeat(64), expired = 'c'.repeat(64), disabled = 'd'.repeat(64);
  seed.users.push({ ...template, id: 'disabled-account', username: 'disabled', status: 'inactive' });
  seed.sessions = [
    { key: digest(token), userId: admin.id, expiresAt: Date.now() + 600000 },
    { key: digest(studentToken), userId: student.id, expiresAt: Date.now() + 600000 },
    { key: digest(expired), userId: admin.id, expiresAt: Date.now() - 1000 },
    { key: digest(disabled), userId: 'disabled-account', expiresAt: Date.now() + 600000 },
  ];
  for (let i=0;i<100;i++) {
    const id='extra-'+i;
    seed.users.push({ ...template, id, username: 'extra_'+i });
    seed.sessions.push({ key: digest(id), userId: id, expiresAt: Date.now() + 600000 });
  }
  const { db, options } = await fixture(t, () => seed);
  const other = await openPostgresDatabase(options);
  t.after(() => other.close());
  let optimized = 0;
  const run=db.run.bind(db);
  db.run=(work, flags)=>run(()=>{
    if(flags?.identityReadsOnly){
      optimized++;
      assert.ok(db.state.users.length<=1); assert.ok(db.state.sessions.length<=1);
      if(db.state.sessions.length) assert.equal(db.state.sessions[0].key,flags.sessionKey);
      assert.throws(()=>db.state.students,/hydration is disabled/);
    }
    return work();
  },flags);
  const server=createApplication({database:db});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try {
    const get=async(path, bearer)=>{
      const response=await fetch(`http://127.0.0.1:${server.address().port}${path}`,{headers:bearer?{authorization:'Bearer '+bearer}:{}});
      return {status:response.status,body:await response.json()};
    };
    const current=await get('/api/auth/me',token);assert.equal(current.status,200);assert.equal(current.body.data.id,admin.id);
    assert.doesNotMatch(JSON.stringify(current.body),/passwordHash|expiresAt/);
    assert.equal((await get('/api/students?pageSize=2',token)).body.data.list.length,2);
    assert.equal((await get('/api/auth/me',studentToken)).body.data.id,student.id);
    assert.equal((await get('/api/students/me',studentToken)).body.data.id,'student-1');
    assert.equal((await get('/api/students/student-2',studentToken)).status,403);
    for(const bearer of [undefined,'malformed',expired,disabled,'f'.repeat(64)])assert.equal((await get('/api/auth/me?userId='+admin.id,bearer)).status,401);
    assert.equal(optimized,10);
    await assert.rejects(db.run(()=>db.save(),{identityReadsOnly:true,sessionKey:digest(token)}),/cannot write/);
    await other.run(()=>{other.state.users.find(user=>user.id===admin.id).role='teacher';other.save();});
    assert.equal((await get('/api/auth/me',token)).body.data.role,'teacher');
    await other.run(()=>{other.state.users.find(user=>user.id===admin.id).status='inactive';other.save();});
    assert.equal((await get('/api/auth/me',token)).status,401);
    await other.run(()=>{other.state.users.find(user=>user.id===admin.id).status='active';other.state.sessions=other.state.sessions.filter(session=>session.key!==digest(token));other.save();});
    assert.equal((await get('/api/auth/me',token)).status,401);
    assert.equal((await get('/api/auth/me',studentToken)).status,200);
  }finally{server.closeAllConnections();server.close();await server.databaseClosed;}
});

test('v4 center extraction preserves history/order and rolls back cross-domain failures', enabled, async t => {
  const seed=initialState(null,{}),teacher=seed.users.find(user=>user.role==='teacher');
  seed.center={branches:[{id:'branch-a',name:'Original',active:true,legacy:{preserved:true}}],classes:[{id:'class-a',branchId:'branch-a',teacherId:teacher.id,name:'Math',active:true}],enrollments:[
    {id:'entry-a',classId:'class-a',studentId:'student-1',active:true,pauses:[{from:'2020-01-01',to:'2020-01-10'}]},
    {id:'entry-history',classId:'class-a',studentId:'student-2',active:false,withdrawnAt:'2020-02-01'}
  ],sessions:[{id:'session-history',classId:'class-a',topic:'Retained session'}],audit:[{reason:'Retained audit'}],counter:0};
  const {db,options}=await fixture(t,()=>structuredClone(seed));await db.close();
  const client=new pg.Client({connectionString:options.connectionString});await client.connect();
  try{
    await client.query('BEGIN');
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT center_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS quizzes_extracted`);
    for(const name of ['study_quiz_attempts','study_quizzes','study_question_bank']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS homework_extracted`);
    for(const name of ['study_submission_files','study_submissions','study_assignments']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS billing_extracted`);
    await client.query(`DROP TABLE "${options.schema}".tuition_run_charges`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP CONSTRAINT tuition_charge_run_fk`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP COLUMN billing_run_id`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_runs`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_plans`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS finance_extracted`);
    for(const table of['tuition_audit','tuition_refunds','tuition_adjustments','tuition_payments','tuition_charges'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS workflows_extracted`);
    for(const table of ['makeup_bookings','leave_requests','attendance_records'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    for(const table of ['class_sessions','enrollments','classes','rooms','courses','subjects','branches'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    await client.query(`UPDATE "${options.schema}".app_state SET storage_version=4,payload=$1::jsonb`,[JSON.stringify({...seed,users:[],sessions:[],students:[]})]);
    await client.query(`ALTER TABLE "${options.schema}".app_state ADD CONSTRAINT students_extracted CHECK(storage_version=4 AND payload->'students'='[]'::jsonb AND payload->'users'='[]'::jsonb AND payload->'sessions'='[]'::jsonb)`);
    await client.query('COMMIT');
    const migrated=await openPostgresDatabase(options);
    try{
      assert.deepEqual(await migrated.run(()=>migrated.state),seed);
      const raw=(await client.query(`SELECT payload,storage_version FROM "${options.schema}".app_state`)).rows[0];
      assert.equal(raw.storage_version,12);for(const key of ['branches','classes','enrollments'])assert.deepEqual(raw.payload.center[key],[]);
      assert.deepEqual(raw.payload.center.sessions,[]);
      await assert.rejects(migrated.run(()=>{migrated.state.center.enrollments[0].studentId='missing';migrated.state.center.counter=99;migrated.state.users[0].lastLogin='must roll back';migrated.save();}),error=>error.code==='23503');
      assert.deepEqual(await migrated.run(()=>migrated.state),seed);
      await assert.rejects(migrated.run(()=>{migrated.state.center.branches=[];migrated.save();}),error=>error.code==='23503');
      assert.deepEqual(await migrated.run(()=>migrated.state),seed);
      const oldVersion=(await client.query(`SELECT xmin::text AS version FROM "${options.schema}".branches WHERE id='branch-a'`)).rows[0].version;
      await migrated.run(()=>{migrated.state.center.branches.unshift({id:'new-branch',name:'Prepend',active:true});migrated.save();});
      assert.equal((await client.query(`SELECT xmin::text AS version FROM "${options.schema}".branches WHERE id='branch-a'`)).rows[0].version,oldVersion);
      const expected=structuredClone(seed);expected.center.branches.unshift({id:'new-branch',name:'Prepend',active:true});
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const query=client.query.bind(client);
      client.query=async(...args)=>{const result=await query(...args);if(args[0].includes('to_jsonb(app_state)'))await migrated.run(()=>{migrated.state.center.classes[0].name='Changed after backup snapshot';migrated.state.center.audit.push({reason:'Concurrent change'});migrated.save();});return result;};
      const {readPostgresSnapshot}=await import('../src/infrastructure/database/postgres-students.mjs');
      assert.deepEqual(await readPostgresSnapshot(client,options.schema),expected);await query('COMMIT');client.query=query;
      expected.center.classes[0].name='Changed after backup snapshot';expected.center.audit.push({reason:'Concurrent change'});
      await migrated.close();const reopened=await openPostgresDatabase(options);try{assert.deepEqual(await reopened.run(()=>reopened.state),expected);}finally{await reopened.close();}
    }finally{await migrated.close();}
  }finally{await client.end();}
});

test('invalid center references and duplicate records abort migration without changing the source', enabled, async t=>{
  for(const scenario of ['duplicate','branch','teacher','student'])await t.test(scenario,async child=>{
    const seed=initialState(null,{});
    seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:scenario==='branch'?'missing':'b',teacherId:scenario==='teacher'?'missing':seed.users[1].id}],enrollments:[{id:'e',classId:'c',studentId:scenario==='student'?'missing':'student-1'}]};
    if(scenario==='duplicate')seed.center.branches.push({id:'b'});
    const {client,schema,options}=await legacyFixture(child,seed);
    await assert.rejects(openPostgresDatabase(options),error=>scenario==='duplicate'?/duplicate center ID/.test(error.message):error.code==='23503');
    assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload,seed);
    assert.equal((await client.query('SELECT to_regclass($1) AS name',[`"${schema}".classes`])).rows[0].name,null);
  });
});

test('two APIs compete for the last class seat without duplicating relational enrollments', enabled, async t=>{
  const seed=initialState(null,{}),teacher=seed.users.find(user=>user.role==='teacher');
  seed.center={branches:[{id:'b',name:'Branch',active:true}],subjects:[{id:'subject',name:'Subject',active:true}],courses:[{id:'course',subjectId:'subject',name:'Course',active:true}],classes:[{id:'c',branchId:'b',teacherId:teacher.id,courseId:'course',name:'One seat',capacity:1,active:true}],enrollments:[]};
  const {db,options}=await fixture(t,()=>seed),other=await openPostgresDatabase(options);
  const servers=[createApplication({database:db}),createApplication({database:other})];
  try{
    for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}
    const post=async(index,path,input,token)=>{
      const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(input)});
      return {status:response.status,body:await response.json()};
    };
    const login=await post(0,'/api/auth/login',{username:'admin',password:'123456'});
    assert.equal(login.status,200);const token=login.body.data.token;
    const results=await Promise.all([post(0,'/api/v1/enrollments',{classId:'c',studentId:'student-1',active:true},token),post(1,'/api/v1/enrollments',{classId:'c',studentId:'student-2',active:true},token)]);
    assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
    assert.equal(await db.run(()=>db.state.center.enrollments.length),1);
    assert.equal(await other.run(()=>other.state.center.enrollments.length),1);
    const client=new pg.Client({connectionString:options.connectionString});await client.connect();
    try{assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".enrollments`)).rows[0].count,'1');}finally{await client.end();}
  }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}}
});

test('v5 schedule extraction preserves existing center rows, history and backup consistency', enabled, async t=>{
  const seed=initialState(null,{}),teacher=seed.users.find(user=>user.role==='teacher');
  seed.center={branches:[{id:'b',name:'Branch',active:true}],subjects:[{id:'s',name:'Subject',active:true,legacy:{retained:true}}],courses:[{id:'co',subjectId:'s',name:'Course',active:true}],rooms:[{id:'r',branchId:'b',name:'Room',capacity:10,active:true}],classes:[{id:'c',branchId:'b',teacherId:teacher.id,courseId:'co',capacity:10,active:true}],enrollments:[{id:'e',classId:'c',studentId:'student-1',active:true}],sessions:[{id:'lesson',classId:'c',roomId:'r',topic:'Original',startsAt:'2030-01-01T10:00:00Z',endsAt:'2030-01-01T11:00:00Z',active:false,history:[{reason:'Retained correction'}]}],attendance:[{id:'attendance',sessionId:'lesson',studentId:'student-1',status:'present'}],counter:0};
  const{db,options}=await fixture(t,()=>structuredClone(seed));await db.close();
  const client=new pg.Client({connectionString:options.connectionString});await client.connect();
  try{
    await client.query('BEGIN');await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT center_extracted`);await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS quizzes_extracted`);
    for(const name of ['study_quiz_attempts','study_quizzes','study_question_bank']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS homework_extracted`);
    for(const name of ['study_submission_files','study_submissions','study_assignments']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS billing_extracted`);
    await client.query(`DROP TABLE "${options.schema}".tuition_run_charges`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP CONSTRAINT tuition_charge_run_fk`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP COLUMN billing_run_id`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_runs`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_plans`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS finance_extracted`);
    for(const table of['tuition_audit','tuition_refunds','tuition_adjustments','tuition_payments','tuition_charges'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS workflows_extracted`);
    for(const table of ['makeup_bookings','leave_requests','attendance_records'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    await client.query(`ALTER TABLE "${options.schema}".classes DROP CONSTRAINT classes_course_fk`);await client.query(`ALTER TABLE "${options.schema}".classes DROP COLUMN course_id`);
    for(const table of ['class_sessions','rooms','courses','subjects'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
    const packed={...seed,users:[],students:[],sessions:[],center:{...seed.center,branches:[],classes:[],enrollments:[]}};
    await client.query(`UPDATE "${options.schema}".app_state SET storage_version=5,payload=$1::jsonb`,[JSON.stringify(packed)]);
    await client.query(`ALTER TABLE "${options.schema}".app_state ADD CONSTRAINT students_extracted CHECK(storage_version=5 AND payload->'users'='[]'::jsonb AND payload->'students'='[]'::jsonb AND payload->'sessions'='[]'::jsonb)`);
    await client.query(`ALTER TABLE "${options.schema}".app_state ADD CONSTRAINT center_extracted CHECK(payload#>'{center,branches}'='[]'::jsonb AND payload#>'{center,classes}'='[]'::jsonb AND payload#>'{center,enrollments}'='[]'::jsonb)`);await client.query('COMMIT');
    const{readPostgresSnapshot}=await import('../src/infrastructure/database/postgres-students.mjs');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await client.query('COMMIT');
    const before=(await client.query(`SELECT id,position,profile FROM "${options.schema}".classes`)).rows;
    const upgraded=await openPostgresDatabase(options);
    try{
      assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
      assert.deepEqual((await client.query(`SELECT id,position,profile FROM "${options.schema}".classes`)).rows,before);
      const raw=(await client.query(`SELECT payload,storage_version FROM "${options.schema}".app_state`)).rows[0];assert.equal(raw.storage_version,12);
      for(const key of ['branches','classes','enrollments','subjects','courses','rooms','sessions'])assert.deepEqual(raw.payload.center[key],[]);
      assert.deepEqual(raw.payload.center.attendance,[]);
      await assert.rejects(upgraded.run(()=>{upgraded.state.center.sessions[0].roomId='missing';upgraded.state.center.counter=99;upgraded.state.users[0].lastLogin='must roll back';upgraded.save();}),error=>error.code==='23503');
      assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
      await assert.rejects(upgraded.run(()=>{upgraded.state.center.courses=[];upgraded.save();}),error=>error.code==='23503');
      assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const query=client.query.bind(client);
      client.query=async(...args)=>{const result=await query(...args);if(args[0].includes('to_jsonb(app_state)'))await upgraded.run(()=>{upgraded.state.center.sessions[0].topic='New topic';upgraded.state.center.attendance[0].status='late';upgraded.save();});return result;};
      assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await query('COMMIT');client.query=query;
      const expected=structuredClone(seed);expected.center.sessions[0].topic='New topic';expected.center.attendance[0].status='late';await upgraded.close();const reopened=await openPostgresDatabase(options);try{assert.deepEqual(await reopened.run(()=>reopened.state),expected);}finally{await reopened.close();}
    }finally{await upgraded.close();}
  }finally{await client.end();}
});

test('invalid schedule references roll back legacy migration and preserve source data',enabled,async t=>{
 for(const scenario of ['duplicate','subject','course','branch','room','class'])await t.test(scenario,async child=>{
  const seed=initialState(null,{});seed.center={branches:[{id:'b'}],subjects:[{id:'s'}],courses:[{id:'co',subjectId:scenario==='subject'?'missing':'s'}],rooms:[{id:'r',branchId:scenario==='branch'?'missing':'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id,courseId:scenario==='course'?'missing':'co'}],sessions:[{id:'lesson',classId:scenario==='class'?'missing':'c',roomId:scenario==='room'?'missing':'r'}]};
  if(scenario==='duplicate')seed.center.subjects.push({id:'s'});
  const{client,schema,options}=await legacyFixture(child,seed);await assert.rejects(openPostgresDatabase(options),error=>scenario==='duplicate'?/duplicate center ID/.test(error.message):error.code==='23503');assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload,seed);assert.equal((await client.query('SELECT to_regclass($1) AS name',[`"${schema}".class_sessions`])).rows[0].name,null);
 });
});

test('two APIs cannot schedule the same room and teacher concurrently',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(user=>user.role==='teacher');
 seed.center={branches:[{id:'b',name:'Branch',active:true}],subjects:[{id:'s',name:'Subject',active:true}],courses:[{id:'co',subjectId:'s',name:'Course',active:true}],rooms:[{id:'r',branchId:'b',name:'Room',capacity:10,active:true}],classes:[{id:'c1',branchId:'b',teacherId:teacher.id,courseId:'co',capacity:4,active:true},{id:'c2',branchId:'b',teacherId:teacher.id,courseId:'co',capacity:4,active:true}],enrollments:[],sessions:[]};
 const{db,options}=await fixture(t,()=>seed),other=await openPostgresDatabase(options);const servers=[createApplication({database:db}),createApplication({database:other})];
 try{
  for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}
  const post=async(index,path,input,token)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(input)});return{status:response.status,body:await response.json()};};
  const login=await post(0,'/api/auth/login',{username:'admin',password:'123456'});assert.equal(login.status,200);const token=login.body.data.token;
  const lesson={roomId:'r',topic:'Concurrent lesson',startsAt:'2030-01-01T10:00:00Z',endsAt:'2030-01-01T11:00:00Z',active:true};const results=await Promise.all([post(0,'/api/v1/sessions',{...lesson,classId:'c1'},token),post(1,'/api/v1/sessions',{...lesson,classId:'c2'},token)]);
  assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);assert.equal(await db.run(()=>db.state.center.sessions.length),1);assert.equal(await other.run(()=>other.state.center.sessions.length),1);
  const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".class_sessions`)).rows[0].count,'1');}finally{await client.end();}
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}}
});

test('SQL center reads match SQLite for six roles including paused, withdrawn and makeup-only lesson access',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(user=>user.role==='teacher');
 seed.users.push({...teacher,id:'other-teacher',username:'other_teacher',role:'teacher'},{...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});
 seed.center={branches:[{id:'a',active:true},{id:'b',active:true}],subjects:[{id:'subject',active:true}],courses:[{id:'course',subjectId:'subject',active:true}],rooms:[{id:'room-a',branchId:'a',active:true},{id:'room-b',branchId:'b',active:true}],classes:[{id:'own',branchId:'a',teacherId:teacher.id,courseId:'course',active:true},{id:'other',branchId:'b',teacherId:'other-teacher',courseId:'course',active:true}],enrollments:[{id:'enrollment',classId:'own',studentId:'student-1',active:true,joinedAt:'2020-01-01T00:00:00Z',lifecycle:[{type:'pause',effectiveDate:'2030-01-02',resumeDate:'2030-01-04'},{type:'withdraw',effectiveDate:'2030-01-06'}]}],sessions:[
 {id:'normal',classId:'own',roomId:'room-a',startsAt:'2030-01-01T10:00:00Z',active:true},
 {id:'paused',classId:'own',roomId:'room-a',startsAt:'2030-01-03T10:00:00Z',active:true},
 {id:'withdrawn',classId:'own',roomId:'room-a',startsAt:'2030-01-07T10:00:00Z',active:true},
 {id:'history',classId:'own',roomId:'room-a',startsAt:'2030-01-08T10:00:00Z',active:false},
 {id:'makeup-only',classId:'other',roomId:'room-b',startsAt:'2030-01-09T10:00:00Z',active:true},
 {id:'private',classId:'other',roomId:'room-b',startsAt:'2030-01-10T10:00:00Z',active:true}],attendance:[{sessionId:'history',finalizedAt:'2030-01-08T12:00:00Z',entries:[{studentId:'student-1',status:'excused'}]}],leaveRequests:[{id:'leave',sessionId:'history',studentId:'student-1',status:'approved'}],makeupBookings:[{id:'booking',sourceSessionId:'history',targetSessionId:'makeup-only',studentId:'student-1',status:'booked'}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.centerRead){optimized++;assert.ok(db.state.users.length<=1);assert.throws(()=>db.state.center,/center hydration is disabled/);assert.throws(()=>db.state.students,/student hydration is disabled/);}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'center-read-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{
  for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}
  const request=async(index,path,token,input)=>{const result=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:result.status,body:await result.json()};};
  const resources={branches:['a','b'],rooms:['room-a','room-b'],subjects:['subject'],courses:['course'],classes:['own','other'],enrollments:['enrollment'],sessions:['normal','paused','withdrawn','history','makeup-only','private']};
  for(const role of['admin','manager','teacher','assistant','parent','student']){
   const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);
   for(const[resource,ids]of Object.entries(resources))for(const suffix of['',...ids.map(id=>'/'+id),'/missing']){
    const path='/api/v1/'+resource+suffix+'?role=admin&branchId=b&studentId=student-2';const actual=await request(0,path,tokens[0]),expected=await request(1,path,tokens[1]);assert.deepEqual(actual,expected,role+': '+path);
    if(resource==='sessions'&&!suffix&&['parent','student'].includes(role))assert.deepEqual(actual.body.data.map(row=>row.id),['normal','history','makeup-only']);
   }
  }
  assert.equal(optimized,174);
  await assert.rejects(db.run(()=>db.save(),{centerRead:{resource:'classes'},identityReadsOnly:true}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('v6 workflow extraction preserves attendance, leave and makeup history and rolls back invalid links',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(user=>user.role==='teacher');seed.center={branches:[{id:'b'}],subjects:[{id:'s'}],courses:[{id:'co',subjectId:'s'}],rooms:[{id:'r',branchId:'b'}],classes:[{id:'a',branchId:'b',teacherId:teacher.id,courseId:'co'},{id:'b-class',branchId:'b',teacherId:teacher.id,courseId:'co'}],sessions:[{id:'source',classId:'a',roomId:'r'},{id:'target',classId:'b-class',roomId:'r'}],enrollments:[],attendance:[{sessionId:'source',entries:[{studentId:'student-1',status:'excused'}],version:2,finalizedAt:'2030-01-01T12:00:00Z',audit:[{reason:'Retained correction'}]}],leaveRequests:[{id:'leave',studentId:'student-1',sessionId:'source',requestedBy:'deleted-actor',status:'approved',reason:'Retained reason'}],makeupBookings:[{id:'booking',studentId:'student-1',sourceSessionId:'source',targetSessionId:'target',createdBy:'deleted-actor',status:'completed'}],counter:0};
 const{db,options}=await fixture(t,()=>structuredClone(seed));await db.close();const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{
  await client.query('BEGIN');await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT workflows_extracted`);await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS quizzes_extracted`);
    for(const name of ['study_quiz_attempts','study_quizzes','study_question_bank']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS homework_extracted`);
    for(const name of ['study_submission_files','study_submissions','study_assignments']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS billing_extracted`);
    await client.query(`DROP TABLE "${options.schema}".tuition_run_charges`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP CONSTRAINT tuition_charge_run_fk`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP COLUMN billing_run_id`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_runs`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_plans`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS finance_extracted`);
    for(const table of['tuition_audit','tuition_refunds','tuition_adjustments','tuition_payments','tuition_charges'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);for(const table of['makeup_bookings','leave_requests','attendance_records'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
  const packed={...seed,users:[],sessions:[],students:[],center:{...seed.center,...Object.fromEntries(['branches','subjects','courses','rooms','classes','sessions','enrollments'].map(key=>[key,[]]))}};
  await client.query(`UPDATE "${options.schema}".app_state SET storage_version=6,payload=$1::jsonb`,[JSON.stringify(packed)]);await client.query(`ALTER TABLE "${options.schema}".app_state ADD CONSTRAINT students_extracted CHECK(storage_version=6 AND payload->'users'='[]'::jsonb AND payload->'sessions'='[]'::jsonb AND payload->'students'='[]'::jsonb)`);await client.query('COMMIT');
  const upgraded=await openPostgresDatabase(options);try{
   assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);const raw=(await client.query(`SELECT payload,storage_version FROM "${options.schema}".app_state`)).rows[0];assert.equal(raw.storage_version,12);for(const key of['attendance','leaveRequests','makeupBookings'])assert.deepEqual(raw.payload.center[key],[]);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.makeupBookings[0].targetSessionId='missing';upgraded.state.center.counter=99;upgraded.state.users[0].lastLogin='roll back';upgraded.save();}),error=>error.code==='23503');assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.attendance.push({...upgraded.state.center.attendance[0]});upgraded.save();}),/duplicate workflow key/);assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const query=client.query.bind(client);client.query=async(...args)=>{const result=await query(...args);if(args[0].includes('to_jsonb(app_state)'))await upgraded.run(()=>{upgraded.state.center.attendance[0].version=3;upgraded.state.center.makeupBookings[0].status='absent';upgraded.state.center.counter=1;upgraded.save();});return result;};const{readPostgresSnapshot}=await import('../src/infrastructure/database/postgres-students.mjs');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await query('COMMIT');client.query=query;
   const expected=structuredClone(seed);expected.center.attendance[0].version=3;expected.center.makeupBookings[0].status='absent';expected.center.counter=1;await upgraded.close();const reopened=await openPostgresDatabase(options);try{assert.deepEqual(await reopened.run(()=>reopened.state),expected);}finally{await reopened.close();}
  }finally{await upgraded.close();}
 }finally{await client.end();}
});

test('invalid workflow snapshots roll back migration without partial workflow tables',enabled,async t=>{
 for(const scenario of['attendance-session','attendance-duplicate','leave-student','booking-target','same-session'])await t.test(scenario,async child=>{
  const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],sessions:[{id:'source',classId:'c'},{id:'target',classId:'c'}],attendance:[{sessionId:scenario==='attendance-session'?'missing':'source',entries:[]}],leaveRequests:[{id:'leave',sessionId:'source',studentId:scenario==='leave-student'?'missing':'student-1'}],makeupBookings:[{id:'booking',sourceSessionId:'source',targetSessionId:scenario==='booking-target'?'missing':scenario==='same-session'?'source':'target',studentId:'student-1'}]};
  if(scenario==='attendance-duplicate')seed.center.attendance.push({...seed.center.attendance[0]});
  const{client,schema,options}=await legacyFixture(child,seed);await assert.rejects(openPostgresDatabase(options),error=>scenario==='attendance-duplicate'?/duplicate workflow key/.test(error.message):scenario==='same-session'?error.code==='23514':error.code==='23503');assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload,seed);assert.equal((await client.query('SELECT to_regclass($1) AS name',[`"${schema}".attendance_records`])).rows[0].name,null);
 });
});

test('v7 finance extraction preserves full ledger history and rollback/recovery consistency',enabled,async t=>{
 const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],enrollments:[{id:'e',classId:'c',studentId:'student-1',active:true}],charges:[{id:'charge',classId:'c',studentId:'student-1',amount:1000,description:'Updated',dueDate:'2030-01-01',revision:4,voidedAt:null,billing:{runId:'retained-run'}}],payments:[{id:'payment',chargeId:'charge',amount:600,method:'bank_transfer',reference:'BANK-ONE',requestId:'payment-request',recordedBy:'deleted-actor'}],refunds:[{id:'refund',paymentId:'payment',amount:100,reason:'Retained reason',requestId:'refund-request',recordedBy:'deleted-actor'}],chargeAdjustments:[{id:'adjustment',chargeId:'charge',delta:-100,reason:'Retained discount',recordedBy:'deleted-actor'}],financeAudit:[{id:'audit',chargeId:'charge',changedBy:'deleted-actor',before:{description:'Original'},after:{description:'Updated'}}],billingRuns:[{id:'retained-run',chargeIds:['charge'],waivers:[]}],counter:0};
 const{db,options}=await fixture(t,()=>structuredClone(seed));await db.close();const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{
  await client.query('BEGIN');await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT finance_extracted`);await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS quizzes_extracted`);
    for(const name of ['study_quiz_attempts','study_quizzes','study_question_bank']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS homework_extracted`);
    for(const name of ['study_submission_files','study_submissions','study_assignments']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS billing_extracted`);
    await client.query(`DROP TABLE "${options.schema}".tuition_run_charges`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP CONSTRAINT tuition_charge_run_fk`);
    await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP COLUMN billing_run_id`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_runs`);
    await client.query(`DROP TABLE "${options.schema}".tuition_billing_plans`);for(const table of['tuition_audit','tuition_refunds','tuition_adjustments','tuition_payments','tuition_charges'])await client.query(`DROP TABLE "${options.schema}"."${table}"`);
  const packed={...seed,users:[],sessions:[],students:[],center:{...seed.center,branches:[],classes:[],enrollments:[]}};await client.query(`UPDATE "${options.schema}".app_state SET storage_version=7,payload=$1::jsonb`,[JSON.stringify(packed)]);await client.query(`ALTER TABLE "${options.schema}".app_state ADD CONSTRAINT students_extracted CHECK(storage_version=7 AND payload->'users'='[]'::jsonb AND payload->'sessions'='[]'::jsonb AND payload->'students'='[]'::jsonb)`);await client.query('COMMIT');
  const upgraded=await openPostgresDatabase(options);try{
   assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);const raw=(await client.query(`SELECT payload,storage_version FROM "${options.schema}".app_state`)).rows[0];assert.equal(raw.storage_version,12);for(const key of['charges','payments','refunds','chargeAdjustments','financeAudit'])assert.deepEqual(raw.payload.center[key],[]);assert.deepEqual(raw.payload.center.billingRuns,[]);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.payments.push({id:'bad',chargeId:'missing',amount:10,method:'cash',requestId:'bad',recordedBy:'deleted-actor'});upgraded.state.center.counter=99;upgraded.state.users[0].lastLogin='must roll back';upgraded.save();}),error=>error.code==='23503');assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.payments[0].amount=1.5;upgraded.save();}),/whole VND/);assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const query=client.query.bind(client);client.query=async(...args)=>{const result=await query(...args);if(args[0].includes('to_jsonb(app_state)'))await upgraded.run(()=>{upgraded.state.center.refunds[0].reason='Concurrent correction';upgraded.state.center.financeAudit[0].after.description='Concurrent audit';upgraded.state.center.counter=1;upgraded.save();});return result;};const{readPostgresSnapshot}=await import('../src/infrastructure/database/postgres-students.mjs');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await query('COMMIT');client.query=query;
   const expected=structuredClone(seed);expected.center.refunds[0].reason='Concurrent correction';expected.center.financeAudit[0].after.description='Concurrent audit';expected.center.counter=1;await upgraded.close();const reopened=await openPostgresDatabase(options);try{assert.deepEqual(await reopened.run(()=>reopened.state),expected);}finally{await reopened.close();}
  }finally{await upgraded.close();}
 }finally{await client.end();}
});

test('invalid legacy finance data aborts migration without changing the source',enabled,async t=>{
 for(const scenario of['duplicate-id','amount','student','refund-payment','request-key','bank-reference'])await t.test(scenario,async child=>{
  const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],charges:[{id:'charge',classId:'c',studentId:scenario==='student'?'missing':'student-1',amount:scenario==='amount'?0:1000}],payments:[{id:'payment',chargeId:'charge',amount:200,method:'bank_transfer',reference:'BANK',requestId:'req',recordedBy:'deleted-actor'}],refunds:[{id:'refund',paymentId:scenario==='refund-payment'?'missing':'payment',amount:100,requestId:'refund',recordedBy:'deleted-actor'}]};
  if(scenario==='duplicate-id')seed.center.charges.push({...seed.center.charges[0]});if(scenario==='request-key')seed.center.payments.push({...seed.center.payments[0],id:'payment-2',reference:'OTHER'});if(scenario==='bank-reference')seed.center.payments.push({...seed.center.payments[0],id:'payment-2',requestId:'other',recordedBy:'other-actor'});
  const{client,schema,options}=await legacyFixture(child,seed);await assert.rejects(openPostgresDatabase(options),error=>scenario==='duplicate-id'?/duplicate finance ID/.test(error.message):scenario==='amount'?/whole VND/.test(error.message):['request-key','bank-reference'].includes(scenario)?error.code==='23505':error.code==='23503');assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload,seed);assert.equal((await client.query('SELECT to_regclass($1) AS name',[`"${schema}".tuition_charges`])).rows[0].name,null);
 });
});

test('two APIs deduplicate receipts/refunds and reject concurrent overpayment/refund',enabled,async t=>{
 const seed=initialState(null,{});seed.center={branches:[{id:'b',active:true}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id,name:'Class',active:true}],enrollments:[{id:'e',classId:'c',studentId:'student-1',active:true}],charges:[{id:'charge',classId:'c',studentId:'student-1',amount:1000,description:'Tuition',dueDate:'2030-01-01',revision:0,voidedAt:null}]};
 const{db,options}=await fixture(t,()=>seed),other=await openPostgresDatabase(options),servers=[createApplication({database:db}),createApplication({database:other})];try{
  for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}
  const post=async(index,path,input,token)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(input)});return{status:response.status,body:await response.json()};};const login=await post(0,'/api/auth/login',{username:'admin',password:'123456'});assert.equal(login.status,200);const token=login.body.data.token;
  const receipt={chargeId:'charge',amount:200,method:'bank_transfer',reference:'BANK-RACE',requestId:'pay-once'};const paid=await Promise.all([post(0,'/api/v1/payments',receipt,token),post(1,'/api/v1/payments',receipt,token)]);assert.deepEqual(paid.map(row=>row.status),[200,200]);assert.equal(paid[0].body.data.payments[0].id,paid[1].body.data.payments[0].id);const paymentId=paid[0].body.data.payments[0].id;
  const refund={amount:100,reason:'Correction',requestId:'refund-once'},path='/api/v1/payments/'+paymentId+'/refunds';const refunds=await Promise.all([post(0,path,refund,token),post(1,path,refund,token)]);assert.deepEqual(refunds.map(row=>row.status),[200,200]);assert.equal(await db.run(()=>db.state.center.payments.length),1);assert.equal(await db.run(()=>db.state.center.refunds.length),1);
  const extra=await Promise.all([post(0,'/api/v1/payments',{chargeId:'charge',amount:800,method:'cash',reference:'',requestId:'extra-1'},token),post(1,'/api/v1/payments',{chargeId:'charge',amount:800,method:'cash',reference:'',requestId:'extra-2'},token)]);assert.deepEqual(extra.map(row=>row.status).sort(),[200,409]);const success=extra.find(row=>row.status===200).body.data;const bigPayment=success.payments.find(row=>row.amount===800);const bigPath='/api/v1/payments/'+bigPayment.id+'/refunds';const overRefund=await Promise.all([post(0,bigPath,{amount:600,reason:'Return',requestId:'return-1'},token),post(1,bigPath,{amount:600,reason:'Return',requestId:'return-2'},token)]);assert.deepEqual(overRefund.map(row=>row.status).sort(),[200,409]);const final=overRefund.find(row=>row.status===200).body.data;assert.equal(final.received,1000);assert.equal(final.refunded,700);assert.equal(final.paid,300);assert.equal(final.balance,700);
  const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".tuition_payments`)).rows[0].count,'2');assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".tuition_refunds`)).rows[0].count,'2');}finally{await client.end();}
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}}
});

test('v8 billing migration preserves run snapshots, links, rollback and repeatable-read export',enabled,async t=>{
 const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],billingPlans:[{id:'plan',classId:'c',rate:1000,history:[{rate:900}]}],billingRuns:[{id:'run',classId:'c',planId:'plan',createdBy:'deleted-actor',requestId:'once',chargeIds:['charge'],items:[{studentId:'student-2',waived:true}],waivers:[{reason:'Scholarship'}]}],charges:[{id:'charge',classId:'c',studentId:'student-1',amount:1000,billing:{runId:'run',planId:'plan'}}],counter:0};
 const{db,options}=await fixture(t,()=>structuredClone(seed));await db.close();const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{
  await client.query('BEGIN');await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS quizzes_extracted`);
    for(const name of ['study_quiz_attempts','study_quizzes','study_question_bank']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS homework_extracted`);
    for(const name of ['study_submission_files','study_submissions','study_assignments']) await client.query(`DROP TABLE "${options.schema}".${name}`);await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT billing_extracted`);await client.query(`DROP TABLE "${options.schema}".tuition_run_charges`);await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP CONSTRAINT tuition_charge_run_fk`);await client.query(`ALTER TABLE "${options.schema}".tuition_charges DROP COLUMN billing_run_id`);await client.query(`DROP TABLE "${options.schema}".tuition_billing_runs`);await client.query(`DROP TABLE "${options.schema}".tuition_billing_plans`);await client.query(`UPDATE "${options.schema}".app_state SET storage_version=8,payload=jsonb_set(jsonb_set(payload,'{center,billingPlans}',$1::jsonb),'{center,billingRuns}',$2::jsonb)`,[JSON.stringify(seed.center.billingPlans),JSON.stringify(seed.center.billingRuns)]);await client.query('COMMIT');
  const upgraded=await openPostgresDatabase(options);try{
   assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".tuition_run_charges`)).rows[0].count,'1');
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.billingRuns[0].chargeIds=['missing'];upgraded.state.center.counter=99;upgraded.save();}),error=>error.code==='23503');assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.billingPlans[0].rate=0;upgraded.save();}),/whole VND/);
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const{readPostgresSnapshot}=await import('../src/infrastructure/database/postgres-students.mjs');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await upgraded.run(()=>{upgraded.state.center.billingRuns[0].waivers.push({reason:'Retained history'});upgraded.save();});assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await client.query('COMMIT');
   const expected=structuredClone(seed);expected.center.billingRuns[0].waivers.push({reason:'Retained history'});await upgraded.close();const reopened=await openPostgresDatabase(options);try{assert.deepEqual(await reopened.run(()=>reopened.state),expected);}finally{await reopened.close();}
  }finally{await upgraded.close();}
 }finally{await client.end();}
});

test('invalid legacy billing data rolls back all migration changes',enabled,async t=>{
 for(const scenario of['rate','class','plan','charge','duplicate-request','duplicate-id'])await t.test(scenario,async child=>{
  const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],billingPlans:[{id:'plan',classId:scenario==='class'?'missing':'c',rate:scenario==='rate'?0:1000}],billingRuns:[{id:'run',planId:scenario==='plan'?'missing':'plan',classId:'c',createdBy:'actor',requestId:'once',chargeIds:[scenario==='charge'?'missing':'charge']}],charges:[{id:'charge',classId:'c',studentId:'student-1',amount:1000,billing:{runId:'run'}}]};if(scenario==='duplicate-request')seed.center.billingRuns.push({...seed.center.billingRuns[0],id:'other',chargeIds:[]});if(scenario==='duplicate-id')seed.center.billingPlans.push({...seed.center.billingPlans[0]});
  const{client,schema,options}=await legacyFixture(child,seed);await assert.rejects(openPostgresDatabase(options));assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload,seed);assert.equal((await client.query('SELECT to_regclass($1) AS name',[`"${schema}".tuition_billing_plans`])).rows[0].name,null);
 });
});

test('scoped SQL finance reads match SQLite for six roles and preserve report-filter errors',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');
 seed.users.push({...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});
 seed.center={branches:[{id:'a',name:'A'},{id:'b',name:'B'}],classes:[{id:'own',name:'Own',branchId:'a',teacherId:teacher.id},{id:'other',name:'Other',branchId:'b',teacherId:teacher.id},{id:'empty',name:'Empty',branchId:'a',teacherId:teacher.id}],enrollments:[{id:'e1',classId:'own',studentId:'student-1',active:false},{id:'e2',classId:'other',studentId:'student-2',active:true}],charges:[{id:'own-fee',classId:'own',studentId:'student-1',amount:1000,dueDate:'2020-01-01',description:'Own'},{id:'history-fee',classId:'other',studentId:'student-1',amount:900,dueDate:'2030-01-01',description:'Charge without membership'},{id:'private-fee',classId:'other',studentId:'student-2',amount:2000,dueDate:'2030-01-01'},{id:'void-fee',classId:'own',studentId:'student-1',amount:500,dueDate:'2020-01-01',voidedAt:'2020-01-02'}],payments:[{id:'p',chargeId:'own-fee',amount:300,requestId:'secret-retry',recordedBy:'deleted'}],refunds:[{id:'r',paymentId:'p',amount:100,requestId:'secret-refund',recordedBy:'deleted'}],chargeAdjustments:[{id:'d',chargeId:'own-fee',delta:-100}],assignments:[{id:'do-not-hydrate',private:true}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.financeRead){optimized++;assert.ok(db.state.users.length<=1);assert.equal(db.state.center.assignments,undefined);assert.equal(db.state.center.billingRuns,undefined);const user=db.state.users[0];if(user?.role==='manager')assert.ok(db.state.center.charges.every(row=>row.classId==='own'));if(['parent','student'].includes(user?.role))assert.ok(db.state.center.charges.every(row=>row.studentId==='student-1'));}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'finance-read-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}
 const request=async(index,path,token,input)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};
 const paths=['/api/v1/charges',...['own-fee','history-fee','private-fee','void-fee','missing'].map(id=>'/api/v1/charges/'+id),...['','?classId=own','?classId=other','?classId=empty','?classId=missing','?studentId=student-1','?studentId=student-2','?studentId=missing','?branchId=a','?branchId=b','?branchId=missing','?from=2029-01-01','?to=2021-01-01','?from=invalid','?from=2030-02-30','?from=2030-01-02&to=2030-01-01'].map(q=>'/api/v1/reports/finance'+q)];
 for(const role of['admin','manager','teacher','assistant','parent','student']){const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);for(const path of paths)assert.deepEqual(await request(0,path,tokens[0]),await request(1,path,tokens[1]),role+': '+path);}
 for(const path of paths.slice(0,2))assert.deepEqual(await request(0,path),await request(1,path));assert.equal(optimized,134);
 await assert.rejects(db.run(()=>db.save(),{identityReadsOnly:true,financeRead:{kind:'report'}}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('v9 homework migration preserves private files, versions and grade history across rollback, backup and reopen',enabled,async t=>{
 const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],assignments:[{id:'a',classId:'c',title:'Homework',publishedAt:'2030-01-01',createdBy:'deleted-teacher'}],submissions:[{id:'s',assignmentId:'a',studentId:'student-1',revision:3,draft:{content:'Private draft',fileIds:['f']},versions:[{id:'v',requestId:'once',content:'Submitted answer',fileIds:['f'],grade:{score:9,publishedAt:null},publishedGrade:{score:8,publishedAt:'2030-01-02'},gradeHistory:[{score:7,gradedBy:'deleted-teacher'}]}]}],submissionFiles:[{id:'f',submissionId:'s',mime:'application/pdf',name:'answer.pdf',base64:'JVBERi0=',size:5}],counter:0};
 const{db,options}=await fixture(t,()=>structuredClone(seed));await db.close();const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{
  await client.query('BEGIN');await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS quizzes_extracted`);
    for(const name of ['study_quiz_attempts','study_quizzes','study_question_bank']) await client.query(`DROP TABLE "${options.schema}".${name}`);await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT homework_extracted`);for(const table of['study_submission_files','study_submissions','study_assignments'])await client.query(`DROP TABLE "${options.schema}".${table}`);const packed=(await client.query(`SELECT payload FROM "${options.schema}".app_state`)).rows[0].payload;for(const key of['assignments','submissions','submissionFiles'])packed.center[key]=seed.center[key];await client.query(`UPDATE "${options.schema}".app_state SET storage_version=9,payload=$1::jsonb`,[JSON.stringify(packed)]);await client.query('COMMIT');
  const{readPostgresSnapshot}=await import('../src/infrastructure/database/postgres-students.mjs');await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await client.query('COMMIT');
  const upgraded=await openPostgresDatabase(options);try{
   assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);const raw=(await client.query(`SELECT payload,storage_version FROM "${options.schema}".app_state`)).rows[0];assert.equal(raw.storage_version,12);for(const key of['assignments','submissions','submissionFiles'])assert.deepEqual(raw.payload.center[key],[]);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.submissions[0].studentId='missing';upgraded.state.center.counter=99;upgraded.state.users[0].lastLogin='rollback';upgraded.save();}),error=>error.code==='23503');assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.submissionFiles[0].submissionId='wrong';upgraded.save();}),/file ownership/);assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await upgraded.run(()=>{upgraded.state.center.submissions[0].versions[0].gradeHistory.push({score:6,gradedBy:'retained'});upgraded.state.center.counter=1;upgraded.save();});assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await client.query('COMMIT');
   const expected=structuredClone(seed);expected.center.submissions[0].versions[0].gradeHistory.push({score:6,gradedBy:'retained'});expected.center.counter=1;await upgraded.close();const reopened=await openPostgresDatabase(options);try{assert.deepEqual(await reopened.run(()=>reopened.state),expected);}finally{await reopened.close();}
  }finally{await upgraded.close();}
 }finally{await client.end();}
});

test('invalid legacy homework rolls back migration without partial learning tables',enabled,async t=>{
 for(const scenario of['class','assignment','student','file-owner','file-missing','duplicate-root','duplicate-id','duplicate-request'])await t.test(scenario,async child=>{
  const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],assignments:[{id:'a',classId:scenario==='class'?'missing':'c'}],submissions:[{id:'s',assignmentId:scenario==='assignment'?'missing':'a',studentId:scenario==='student'?'missing':'student-1',versions:[{id:'v',requestId:'once',fileIds:[scenario==='file-missing'?'missing':'f']}]}],submissionFiles:[{id:'f',submissionId:scenario==='file-owner'?'other':'s',base64:'JVBERi0='}]};if(scenario==='duplicate-root')seed.center.submissions.push({...seed.center.submissions[0],id:'other',versions:[]});if(scenario==='duplicate-id')seed.center.assignments.push({...seed.center.assignments[0]});if(scenario==='duplicate-request')seed.center.submissions[0].versions.push({...seed.center.submissions[0].versions[0],id:'v2'});
  const{client,schema,options}=await legacyFixture(child,seed);await assert.rejects(openPostgresDatabase(options));assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload,seed);assert.equal((await client.query('SELECT to_regclass($1) AS name',[`"${schema}".study_assignments`])).rows[0].name,null);
 });
});

test('v10 quiz extraction preserves immutable question snapshots, answers, history and concurrent backup',enabled,async t=>{
 const seed=initialState(null,{});const question={id:'q',prompt:'Snapshot',options:[{id:'o1',text:'A'},{id:'o2',text:'B'}],multiple:false,correctOptionIds:['o1'],points:2,sourceBankId:'deleted-bank',sourceBankRevision:1};
 seed.center={branches:[{id:'b'}],subjects:[{id:'subject'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],questionBank:[{id:'bank',subjectId:'subject',active:false,revision:3,prompt:'Current bank',history:[{prompt:'Old bank',correctIndexes:[0],updatedBy:'deleted-teacher'}]}],quizzes:[{id:'quiz',classId:'c',questions:[question],resultRelease:'after_close',publishedAt:'2030-01-01'}],quizAttempts:[{id:'attempt',quizId:'quiz',studentId:'student-1',questions:[{...question,options:[...question.options].reverse()}],answers:[{questionId:'q',optionIds:['o1']}],startedAt:'2030-01-01T10:00:00+07:00',endsAt:'2030-01-01T11:00:00+07:00',submittedAt:'2030-01-01T10:30:00+07:00',score:2,maxScore:2,revision:2}],counter:0};
 const{db,options}=await fixture(t,()=>structuredClone(seed));await db.close();const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{
  await client.query('BEGIN');await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);
    await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT IF EXISTS operations_extracted`);
    for(const name of ['notification_deliveries','notification_inbox','notification_policy_audit','notification_policies','notification_preferences','notification_events','enrollment_change_requests']) await client.query(`DROP TABLE "${options.schema}".${name}`);await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT quizzes_extracted`);for(const table of['study_quiz_attempts','study_quizzes','study_question_bank'])await client.query(`DROP TABLE "${options.schema}".${table}`);const packed=(await client.query(`SELECT payload FROM "${options.schema}".app_state`)).rows[0].payload;for(const key of['questionBank','quizzes','quizAttempts'])packed.center[key]=seed.center[key];await client.query(`UPDATE "${options.schema}".app_state SET storage_version=10,payload=$1::jsonb`,[JSON.stringify(packed)]);await client.query('COMMIT');
  const{readPostgresSnapshot}=await import('../src/infrastructure/database/postgres-students.mjs');await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await client.query('COMMIT');
  const upgraded=await openPostgresDatabase(options);try{
   assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);const raw=(await client.query(`SELECT payload,storage_version FROM "${options.schema}".app_state`)).rows[0];assert.equal(raw.storage_version,12);for(const key of['questionBank','quizzes','quizAttempts'])assert.deepEqual(raw.payload.center[key],[]);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.quizAttempts[0].studentId='missing';upgraded.state.center.counter=99;upgraded.state.users[0].lastLogin='rollback';upgraded.save();}),error=>error.code==='23503');assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await upgraded.run(()=>{upgraded.state.center.questionBank[0].history.push({prompt:'Retained change'});upgraded.state.center.questionBank[0].prompt='Changed bank';upgraded.state.center.counter=1;upgraded.save();});assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await client.query('COMMIT');
   const expected=structuredClone(seed);expected.center.questionBank[0].history.push({prompt:'Retained change'});expected.center.questionBank[0].prompt='Changed bank';expected.center.counter=1;await upgraded.close();const reopened=await openPostgresDatabase(options);try{assert.deepEqual(await reopened.run(()=>reopened.state),expected);}finally{await reopened.close();}
  }finally{await upgraded.close();}
 }finally{await client.end();}
});

test('invalid legacy quiz references and duplicate open attempts abort migration atomically',enabled,async t=>{
 for(const scenario of['subject','class','quiz','student','duplicate-id','open-attempt'])await t.test(scenario,async child=>{
  const seed=initialState(null,{});seed.center={branches:[{id:'b'}],subjects:[{id:'subject'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],questionBank:[{id:'bank',subjectId:scenario==='subject'?'missing':'subject'}],quizzes:[{id:'quiz',classId:scenario==='class'?'missing':'c',questions:[]}],quizAttempts:[{id:'attempt',quizId:scenario==='quiz'?'missing':'quiz',studentId:scenario==='student'?'missing':'student-1',submittedAt:null,questions:[],answers:[]}]};if(scenario==='duplicate-id')seed.center.quizzes.push({...seed.center.quizzes[0]});if(scenario==='open-attempt')seed.center.quizAttempts.push({...seed.center.quizAttempts[0],id:'other'});
  const{client,schema,options}=await legacyFixture(child,seed);await assert.rejects(openPostgresDatabase(options));assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload,seed);assert.equal((await client.query('SELECT to_regclass($1) AS name',[`"${schema}".study_quizzes`])).rows[0].name,null);
 });
});

test('two APIs resume one open quiz attempt, reject stale answers and submit once without leaking scores',enabled,async t=>{
 const seed=initialState(null,{}),now=Date.now();seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id,active:true}],enrollments:[{id:'e',classId:'c',studentId:'student-1',active:true}],quizzes:[{id:'quiz',classId:'c',title:'Race',publishedAt:new Date(now-10000).toISOString(),opensAt:new Date(now-10000).toISOString(),closesAt:new Date(now+3600000).toISOString(),durationMinutes:30,maxAttempts:2,resultRelease:'after_close',questions:[{id:'q',prompt:'Choice',options:[{id:'a',text:'A'},{id:'b',text:'B'}],correctOptionIds:['a'],points:2,multiple:false}]}]};
 const{db,options}=await fixture(t,()=>structuredClone(seed)),other=await openPostgresDatabase(options),servers=[createApplication({database:db}),createApplication({database:other})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,method='GET',input,token)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};
 const token=(await request(0,'/api/auth/login','POST',{username:'student',password:'123456'})).body.data.token;
 const starts=await Promise.all([request(0,'/api/v1/quizzes/quiz/attempts','POST',{},token),request(1,'/api/v1/quizzes/quiz/attempts','POST',{},token)]);assert.deepEqual(starts.map(row=>row.status),[200,200]);const attempt=starts[0].body.data;assert.equal(attempt.id,starts[1].body.data.id);assert.equal(attempt.score,null);assert.equal(attempt.questions[0].correctOptionIds,undefined);
 const path='/api/v1/attempts/'+attempt.id;const answers=await Promise.all([request(0,path+'/answers','PUT',{revision:0,questionId:'q',optionIds:['a']},token),request(1,path+'/answers','PUT',{revision:0,questionId:'q',optionIds:['a']},token)]);assert.deepEqual(answers.map(row=>row.status).sort(),[200,409]);const submits=await Promise.all([request(0,path+'/submit','POST',{},token),request(1,path+'/submit','POST',{},token)]);assert.deepEqual(submits.map(row=>row.status),[200,200]);for(const row of submits){assert.equal(row.body.data.score,null);assert.equal(row.body.data.questions[0].correctOptionIds,undefined);}const saved=await db.run(()=>structuredClone(db.state.center.quizAttempts));assert.equal(saved.length,1);assert.equal(saved[0].score,2);assert.equal(saved[0].revision,2);assert.deepEqual(saved[0].answers,[{questionId:'q',optionIds:['a']}]);
 const second=await request(1,'/api/v1/quizzes/quiz/attempts','POST',{},token);assert.equal(second.status,200);assert.notEqual(second.body.data.id,attempt.id);assert.equal((await request(0,'/api/v1/attempts/'+second.body.data.id+'/submit','POST',{},token)).status,200);assert.equal((await request(1,'/api/v1/quizzes/quiz/attempts','POST',{},token)).status,409);
 const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".study_quiz_attempts`)).rows[0].count,'2');}finally{await client.end();}
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}}
});

test('scoped learning reads match SQLite for six roles, history, private drafts and unreleased results',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'other-teacher',username:'other_teacher',role:'teacher'},{...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own'],canGrade:true},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});
 const task=(id,classId,publishedAt='2020-01-01T00:00:00Z')=>({id,classId,title:id,instructions:'Instructions',publishedAt,dueAt:'2035-01-01T00:00:00Z',maxScore:10});
 const root=(id,assignmentId,studentId,files=[])=>({id,assignmentId,studentId,revision:3,draft:null,versions:[{id:id+'-v',requestId:id+'-once',content:'SUBMITTED-'+id,fileIds:files,submittedAt:'2020-01-02T00:00:00Z',late:false,gradeRevision:2,grade:{score:9,feedback:'DRAFT-GRADE-SECRET',publishedAt:null},publishedGrade:{score:7,feedback:'Published',publishedAt:'2020-01-03'},gradeHistory:[{score:5,feedback:'STAFF-HISTORY'}]}]});
 const file=(id,submissionId)=>({id,submissionId,name:id+'.pdf',mime:'application/pdf',size:5,base64:'JVBERi0='});
 const own=root('s1','published','student-1',['f2']);own.draft={content:'OWNER-DRAFT-SECRET',fileIds:['f1'],updatedAt:'2020-01-04'};
 seed.center={branches:[{id:'a',name:'A'},{id:'b',name:'B'}],classes:[{id:'own',branchId:'a',teacherId:teacher.id,name:'Own',active:true},{id:'history',branchId:'a',teacherId:teacher.id,name:'History',active:true},{id:'other',branchId:'b',teacherId:'other-teacher',name:'Other',active:true},{id:'empty',branchId:'a',teacherId:teacher.id,name:'Empty',active:true}],enrollments:[{id:'e1',classId:'own',studentId:'student-1',active:true,joinedAt:'2019-01-01T00:00:00Z'},{id:'e2',classId:'own',studentId:'student-2',active:true},{id:'e3',classId:'history',studentId:'student-1',active:true,joinedAt:'2018-01-01T00:00:00Z',lifecycle:[{type:'pause',effectiveDate:'2019-01-01'}]},{id:'e4',classId:'other',studentId:'student-2',active:true}],assignments:[task('published','own'),task('draft','own',null),task('historical','history'),task('paused-no-history','history'),task('outside','other')],submissions:[own,root('s2','published','student-2',['f3']),root('s3','historical','student-1'),root('s4','outside','student-1'),{...root('s5','draft','student-1'),versions:[],draft:{content:'ONLY-DRAFT-SECRET',fileIds:[]}}],submissionFiles:[file('f1','s1'),file('f2','s1'),file('f3','s2')],quizzes:[{id:'closed-release',classId:'own',title:'Hidden result',publishedAt:'2020-01-01',resultRelease:'after_close',closesAt:'2099-01-01',questions:[{id:'q',correctOptionIds:['ANSWER-SECRET'],points:10}]},{id:'immediate',classId:'own',title:'Released',publishedAt:'2020-01-01',resultRelease:'immediate',questions:[]}],quizAttempts:[{id:'attempt',quizId:'closed-release',studentId:'student-1',submittedAt:'2020-01-02',score:8,questions:[{correctOptionIds:['ANSWER-SECRET'],points:10}],answers:[{questionId:'q',optionIds:['ANSWER-SECRET']}]},{id:'released',quizId:'immediate',studentId:'student-1',submittedAt:'2020-01-03',score:4,maxScore:5,questions:[],answers:[]}],charges:[],notifications:[{id:'UNRELATED'}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.learningRead){optimized++;assert.ok(db.state.users.length<=1);assert.equal(db.state.center.charges,undefined);assert.equal(db.state.center.notifications,undefined);assert.ok(db.state.center.submissionFiles.every(row=>!Object.hasOwn(row,'base64')));if(flags.learningRead.kind==='report'){assert.ok(db.state.center.submissions.every(row=>!row.draft&&row.versions.every(v=>!v.content&&!v.gradeHistory)));assert.ok(db.state.center.quizAttempts.every(row=>!row.questions&&!row.answers));assert.ok(db.state.center.quizzes.every(row=>!row.questions));}if(['parent','student'].includes(db.state.users[0]?.role))assert.ok(db.state.center.submissions.every(row=>row.studentId==='student-1'));}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'learning-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,token,input)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};
 const paths=['/api/v1/assignments',...['published','draft','historical','paused-no-history','outside','missing'].flatMap(id=>['/api/v1/assignments/'+id+'/submission','/api/v1/assignments/'+id+'/submissions']),...['','?classId=own','?classId=history','?classId=other','?classId=empty','?classId=missing','?studentId=student-1','?studentId=student-2','?studentId=missing','?branchId=a','?branchId=b','?branchId=missing','?from=2021-01-01','?to=2020-01-02','?from=invalid','?from=2030-02-30','?from=2030-01-02&to=2030-01-01'].map(q=>'/api/v1/reports/learning'+q)];
 for(const role of['admin','manager','teacher','assistant','parent','student']){const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);for(const path of paths){const actual=await request(0,path,tokens[0]),expected=await request(1,path,tokens[1]);assert.deepEqual(actual,expected,role+': '+path);if(path.startsWith('/api/v1/reports/learning')&&actual.status===200){const json=JSON.stringify(actual.body);for(const secret of['ANSWER-SECRET','DRAFT-GRADE-SECRET','OWNER-DRAFT-SECRET','ONLY-DRAFT-SECRET','STAFF-HISTORY'])assert.ok(!json.includes(secret));assert.equal(actual.body.data.quizzes.find(row=>row.id==='attempt')?.score??null,null);}}}
 assert.deepEqual(await request(0,paths[0]),await request(1,paths[0]));assert.equal(optimized,181);await assert.rejects(db.run(()=>db.save(),{learningRead:{kind:'report'}}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('private study SQL reads preserve file ownership and bank scope including immediate revocation',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'other-teacher',username:'other_teacher',role:'teacher'},{...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});
 const subject=id=>({id,name:id,active:id!=='inactive-subject'}),course=(id,subjectId,active=true)=>({id,subjectId,active}),group=(id,courseId,extra={})=>({id,courseId,branchId:'a',teacherId:teacher.id,active:true,...extra});
 const root=(id,assignmentId,studentId,files)=>({id,assignmentId,studentId,versions:files.length?[{id:id+'-version',fileIds:files,content:'ANSWER-PRIVATE',requestId:id+'-once'}]:[],draft:null});const own=root('root','task','student-1',['submitted']);own.draft={content:'DRAFT-PRIVATE',fileIds:['draft']};const file=(id,submissionId)=>({id,submissionId,name:id+'.pdf',mime:'application/pdf',size:5,base64:'JVBERi0='});
 const bank=(id,subjectId)=>({id,subjectId,prompt:'Question '+id,options:['A','B'],correctIndexes:[0],multiple:false,points:1,active:id!=='archived',revision:1,createdBy:id==='colleague'?'other-teacher':teacher.id,level:'Grade 1',topic:'Algebra',difficulty:'easy',history:[{prompt:'HISTORY-PRIVATE'}]});
 seed.center={branches:[{id:'a'},{id:'b'}],subjects:['math','science','stopped-course-subject','stopped-class-subject','inactive-subject'].map(subject),courses:[course('math-course','math'),course('science-course','science'),course('stopped-course','stopped-course-subject',false),course('stopped-class-course','stopped-class-subject'),course('inactive-subject-course','inactive-subject')],classes:[group('own','math-course'),group('other','science-course',{branchId:'b',teacherId:'other-teacher'}),group('stopped-course-class','stopped-course'),group('stopped-class','stopped-class-course',{active:false}),group('inactive-subject-class','inactive-subject-course')],enrollments:[],assignments:[{id:'task',classId:'own',publishedAt:null},{id:'outside-task',classId:'other',publishedAt:'2020-01-01'}],submissions:[own,root('other-root','task','student-2',['other-file']),root('outside-root','outside-task','student-1',['outside-file'])],submissionFiles:[file('draft','root'),file('submitted','root'),file('unattached','root'),file('other-file','other-root'),file('outside-file','outside-root'),{id:'legacy-file',base64:'JVBERi0='}],questionBank:[bank('mine','math'),bank('colleague','math'),bank('archived','math'),bank('outside','science'),bank('stopped-course-question','stopped-course-subject'),bank('stopped-class-question','stopped-class-subject'),bank('inactive-subject-question','inactive-subject')],notifications:[{id:'UNRELATED'}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(['file','bank'].includes(flags?.learningRead?.kind)){optimized++;assert.ok(db.state.users.length<=1);assert.equal(db.state.center.notifications,undefined);assert.equal(db.state.center.quizAttempts,undefined);const user=db.state.users[0],session=db.state.sessions[0];if(flags.learningRead.kind==='file'){assert.ok(db.state.center.submissionFiles.length<=1);if(user)for(const file of db.state.center.submissionFiles)if(!canReadSubmissionFile(db.state,user,file))assert.equal(file.base64,undefined);assert.ok(db.state.center.submissions.length<=1);assert.ok(db.state.center.submissions.every(row=>!row.draft?.content&&row.versions.every(version=>!version.content)));if(!user||user.status!=='active'||session.expiresAt<=Date.now())assert.equal(db.state.center.submissionFiles.length,0);}else{assert.ok(db.state.center.questionBank.every(row=>!Object.hasOwn(row,'history')));if(user?.role==='teacher')assert.ok(db.state.center.questionBank.every(row=>row.subjectId==='math'));if(user&&!['admin','teacher'].includes(user.role))assert.equal(db.state.center.questionBank.length,0);}}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'private-study-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,token,input)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};
 const paths=[...['draft','submitted','unattached','other-file','outside-file','legacy-file','missing'].map(id=>'/api/v1/submission-files/'+id),...['','?includeArchived=true','?classId=own','?classId=other','?classId=stopped-class','?classId=stopped-course-class','?classId=missing','?subjectId=science','?search=QUESTION','?search=%25_%27','?level=GRADE','?topic=ALG','?difficulty=hard'].map(q=>'/api/v1/question-bank'+q),...['options','options?classId=own','options?classId=other','options?classId=missing','mine','colleague','archived','outside','stopped-course-question','stopped-class-question','inactive-subject-question','missing','outside?classId=own'].map(id=>'/api/v1/question-bank/'+id)];
 const tokensByRole={};for(const role of['admin','manager','teacher','assistant','parent','student']){const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);tokensByRole[role]=tokens;for(const path of paths){const actual=await request(0,path,tokens[0]),expected=await request(1,path,tokens[1]);assert.deepEqual(actual,expected,role+': '+path);}}
 assert.deepEqual(await request(0,paths[0]),await request(1,paths[0]));
 const revoke=state=>{state.center.classes.find(row=>row.id==='own').teacherId='other-teacher';state.users.find(row=>row.role==='parent').studentIds=[];state.users.find(row=>row.role==='student').status='disabled';};await db.run(()=>{revoke(db.state);db.save();});revoke(sqlite.state);sqlite.save();for(const[role,path]of[['teacher','/api/v1/question-bank'],['teacher','/api/v1/submission-files/submitted'],['parent','/api/v1/submission-files/submitted'],['student','/api/v1/submission-files/draft']])assert.deepEqual(await request(0,path,tokensByRole[role][0]),await request(1,path,tokensByRole[role][1]));
 const expire=state=>state.sessions.filter(row=>row.userId===teacher.id).forEach(row=>row.expiresAt=0);await db.run(()=>{expire(db.state);db.save();});expire(sqlite.state);sqlite.save();for(const path of['/api/v1/submission-files/submitted','/api/v1/question-bank']){const actual=await request(0,path,tokensByRole.teacher[0]);assert.equal(actual.status,401);assert.deepEqual(actual,await request(1,path,tokensByRole.teacher[1]));}
 assert.equal(optimized,paths.length*6+7);assert.equal(optimized,205);await assert.rejects(db.run(()=>db.save(),{learningRead:{kind:'file',id:'submitted'}}),/cannot write/);await assert.rejects(db.run(()=>db.save(),{learningRead:{kind:'bank'}}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('v11 operations extraction preserves preferences, policies, retry audit and enrollment decision history',enabled,async t=>{
 const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],enrollments:[{id:'enroll',classId:'c',studentId:'student-1',lifecycle:[{requestId:'request',type:'pause',effectiveDate:'2030-01-01',resumeDate:'2030-02-01'}]}],notificationEvents:[{id:'event',type:'enrollment',key:'once',studentId:'student-1',classId:'c',branchId:'b',message:'Retained message',sourceId:'request'}],notificationPreferences:[{userId:'deleted-recipient',revision:2,events:{general:{in_app:false}}}],notificationPolicies:[{scope:'center',branchId:null,revision:1,events:{}},{scope:'branch',branchId:'b',revision:2,events:{general:{in_app:true}}}],notificationPolicyAudit:[{id:'audit',scope:'branch',branchId:'b',changedBy:'deleted-operator',reason:'Retained policy reason',before:{revision:1},after:{revision:2}}],notifications:[{id:'inbox',eventId:'event',recipientId:'deleted-recipient',message:'Retained message',readAt:'2030-01-02'}],notificationDeliveries:[{id:'delivery',eventId:'event',recipientId:'deleted-recipient',channel:'in_app',notificationId:'inbox',status:'delivered',revision:2,attempts:[{id:'attempt',by:'deleted-operator',requestId:'retry-once',operatorReason:'Retained retry reason'}]}],enrollmentRequests:[{id:'request',enrollmentId:'enroll',studentId:'student-1',classId:'c',status:'approved',type:'pause',requestedBy:'deleted-parent',decidedBy:'deleted-manager',effectiveDate:'2030-01-01',resumeDate:'2030-02-01',feePlan:'Retained fee arrangement',returnPlan:'Retained return plan'}],counter:0};
 const{db,options}=await fixture(t,()=>structuredClone(seed));await db.close();const client=new pg.Client({connectionString:options.connectionString});await client.connect();const{operationsResources,operationsTables}=await import('../src/infrastructure/database/postgres-operations.mjs');try{
  await client.query('BEGIN');await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT students_extracted`);await client.query(`ALTER TABLE "${options.schema}".app_state DROP CONSTRAINT operations_extracted`);for(const key of [...operationsResources].reverse())await client.query(`DROP TABLE "${options.schema}".${operationsTables[key]}`);const packed=(await client.query(`SELECT payload FROM "${options.schema}".app_state`)).rows[0].payload;for(const key of operationsResources)packed.center[key]=seed.center[key];await client.query(`UPDATE "${options.schema}".app_state SET storage_version=11,payload=$1::jsonb`,[JSON.stringify(packed)]);await client.query('COMMIT');
  const{readPostgresSnapshot}=await import('../src/infrastructure/database/postgres-students.mjs');await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await client.query('COMMIT');const upgraded=await openPostgresDatabase(options);try{
   assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);const raw=(await client.query(`SELECT payload,storage_version FROM "${options.schema}".app_state`)).rows[0];assert.equal(raw.storage_version,12);for(const key of operationsResources)assert.deepEqual(raw.payload.center[key],[]);
   await assert.rejects(upgraded.run(()=>{upgraded.state.center.notificationDeliveries[0].eventId='missing';upgraded.state.center.enrollments[0].lifecycle=[];upgraded.state.center.counter=99;upgraded.state.users[0].lastLogin='rollback';upgraded.save();}),error=>error.code==='23503');assert.deepEqual(await upgraded.run(()=>upgraded.state),seed);
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await upgraded.run(()=>{upgraded.state.center.notificationDeliveries[0].attempts.push({id:'retry-history',reason:'Retained correction'});upgraded.state.center.notificationPreferences[0].revision=3;upgraded.state.center.enrollmentRequests[0].feePlan='Updated retained note';upgraded.state.center.counter=1;upgraded.save();});assert.deepEqual(await readPostgresSnapshot(client,options.schema),seed);await client.query('COMMIT');
   const expected=structuredClone(seed);expected.center.notificationDeliveries[0].attempts.push({id:'retry-history',reason:'Retained correction'});expected.center.notificationPreferences[0].revision=3;expected.center.enrollmentRequests[0].feePlan='Updated retained note';expected.center.counter=1;await upgraded.close();const reopened=await openPostgresDatabase(options);try{assert.deepEqual(await reopened.run(()=>reopened.state),expected);}finally{await reopened.close();}
  }finally{await upgraded.close();}
 }finally{await client.end();}
});

test('invalid legacy operations abort without partial notification or request tables',enabled,async t=>{
 for(const scenario of['delivery-event','delivery-inbox','request-enrollment','request-student','duplicate-event','duplicate-delivery','duplicate-inbox','duplicate-preferences','duplicate-policy'])await t.test(scenario,async child=>{
  const seed=initialState(null,{});seed.center={branches:[{id:'b'}],classes:[{id:'c',branchId:'b',teacherId:seed.users[1].id}],enrollments:[{id:'e',classId:'c',studentId:'student-1'}],notificationEvents:[{id:'event',type:'general',key:'once',studentId:'student-1'}],notificationPreferences:[{userId:'deleted-user'}],notificationPolicies:[{scope:'center',branchId:null}],notifications:[{id:'inbox',eventId:'event',recipientId:'deleted-user'}],notificationDeliveries:[{id:'delivery',eventId:scenario==='delivery-event'?'missing':'event',notificationId:scenario==='delivery-inbox'?'missing':'inbox',recipientId:'deleted-user',channel:'in_app'}],enrollmentRequests:[{id:'request',enrollmentId:scenario==='request-enrollment'?'missing':'e',studentId:scenario==='request-student'?'missing':'student-1',classId:'c'}]};
  for(const[name,key]of[['duplicate-event','notificationEvents'],['duplicate-delivery','notificationDeliveries'],['duplicate-inbox','notifications'],['duplicate-preferences','notificationPreferences'],['duplicate-policy','notificationPolicies']])if(scenario===name)seed.center[key].push({...seed.center[key][0],...(['notificationEvents','notificationDeliveries','notifications'].includes(key)?{id:'other'}:{})});
  const{client,schema,options}=await legacyFixture(child,seed);await assert.rejects(openPostgresDatabase(options));assert.deepEqual((await client.query(`SELECT payload FROM "${schema}".app_state`)).rows[0].payload,seed);assert.equal((await client.query('SELECT to_regclass($1) AS name',[`"${schema}".notification_events`])).rows[0].name,null);
 });
});

test('two APIs serialize enrollment approval and deduplicate notification delivery retries',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});seed.center={branches:[{id:'b',active:true}],classes:[{id:'c',branchId:'b',teacherId:teacher.id,active:true}],enrollments:[{id:'e',classId:'c',studentId:'student-1',active:true}]};const{db,options}=await fixture(t,()=>structuredClone(seed)),other=await openPostgresDatabase(options),servers=[createApplication({database:db}),createApplication({database:other})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const post=async(index,path,input,token)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(input)});return{status:response.status,body:await response.json()};};const parent=(await post(0,'/api/auth/login',{username:'parent',password:'123456'})).body.data.token,admin=(await post(1,'/api/auth/login',{username:'admin',password:'123456'})).body.data.token;
 const input={studentId:'student-1',enrollmentIds:['e'],type:'pause',effectiveDate:'2030-01-01',resumeDate:'2030-02-01',reason:'Study break'};const requests=await Promise.all([post(0,'/api/v1/enrollment-requests',input,parent),post(1,'/api/v1/enrollment-requests',input,parent)]);assert.deepEqual(requests.map(row=>row.status).sort(),[200,409]);const id=requests.find(row=>row.status===200).body.data[0].id;const decision={status:'approved',feePlan:'Keep current ledger for review',returnPlan:'Return to class'};const approvals=await Promise.all([post(0,'/api/v1/enrollment-requests/'+id+'/decision',decision,admin),post(1,'/api/v1/enrollment-requests/'+id+'/decision',decision,admin)]);assert.deepEqual(approvals.map(row=>row.status),[200,200]);const state=await db.run(()=>structuredClone(db.state));assert.equal(state.center.enrollmentRequests.length,1);assert.equal(state.center.enrollments[0].lifecycle.length,1);assert.equal(state.center.notificationEvents.filter(row=>row.sourceId===id).length,2);
 const delivery=state.center.notificationDeliveries.find(row=>row.channel==='zalo');assert.ok(delivery);const retry={requestId:'retry-once',revision:delivery.revision,reason:'Manual delivery review'};const retries=await Promise.all([post(0,'/api/v1/notifications/deliveries/'+delivery.id+'/retry',retry,admin),post(1,'/api/v1/notifications/deliveries/'+delivery.id+'/retry',retry,admin)]);assert.deepEqual(retries.map(row=>row.status),[200,200]);const saved=await db.run(()=>structuredClone(db.state.center));const updated=saved.notificationDeliveries.find(row=>row.id===delivery.id);assert.equal(updated.attempts.length,2);assert.notEqual(updated.status,'delivered');assert.equal(new Set(saved.notifications.map(row=>row.eventId+':'+row.recipientId)).size,saved.notifications.length);
 const client=new pg.Client({connectionString:options.connectionString});await client.connect();try{assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".enrollment_change_requests`)).rows[0].count,'1');assert.equal((await client.query(`SELECT count(*) FROM "${options.schema}".notification_events`)).rows[0].count,'2');}finally{await client.end();}
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}}
});

test('scoped operations reads match SQLite for roles, policy inheritance, paging and revoked scopes',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'other-teacher',username:'other_teacher',role:'teacher'},{...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});const roles=['admin','manager','teacher','assistant','parent','student'];
 const{defaultEvents,defaultPreferences}=await import('../src/modules/notifications/service.mjs');
 const event=(id,studentId,classId,branchId)=>({id,type:'general',key:id+'-key',studentId,classId,branchId,message:id});const events=[event('own-event','student-1','own','a'),event('other-event','student-2','other','b'),event('family-history','student-1','other','b'),event('mismatched','student-1','own','b'),event('classless','student-1',null,null)];
 const inbox=[],deliveries=[];for(const role of roles){const user=seed.users.find(row=>row.role===role);inbox.push({id:'legacy-'+role,recipientId:user.id,message:'Legacy'});for(const item of events){inbox.push({id:'inbox-'+role+'-'+item.id,eventId:item.id,recipientId:user.id,message:item.message,readAt:null});deliveries.push({id:'delivery-'+role+'-'+item.id,eventId:item.id,recipientId:user.id,channel:'in_app',status:'delivered',revision:1,attempts:[{id:'attempt-'+role+'-'+item.id,status:'delivered'}]});}}
 deliveries.push({id:'deleted-recipient',eventId:'own-event',recipientId:'deleted',channel:'zalo',status:'blocked',revision:1,attempts:[{id:'blocked',reason:'Not connected'}]},{id:'suppressed',eventId:'own-event',recipientId:'parent',channel:'push',status:'suppressed',revision:2,attempts:[{id:'suppressed-attempt'}]});
 seed.center={branches:[{id:'a',name:'A',active:true},{id:'b',name:'B',active:false},{id:'empty',name:'Empty'}],classes:[{id:'own',branchId:'a',teacherId:teacher.id,name:'Own'},{id:'other',branchId:'b',teacherId:'other-teacher',name:'Other'}],enrollments:[{id:'e1',classId:'own',studentId:'student-1',active:false},{id:'e2',classId:'other',studentId:'student-2',active:true}],notificationEvents:events,notifications:inbox,notificationDeliveries:deliveries,notificationPreferences:[{userId:'parent',revision:3,events:defaultPreferences()},{userId:teacher.id,revision:2,events:defaultPreferences()}],notificationPolicies:[{scope:'center',branchId:null,revision:4,events:defaultEvents()},{scope:'branch',branchId:'a',revision:5,events:defaultEvents()}],notificationPolicyAudit:Array.from({length:25},(_,index)=>({id:'audit-'+index,scope:'branch',branchId:'a',reason:'History '+index,before:{revision:index},after:{revision:index+1}})),enrollmentRequests:[{id:'own-request',enrollmentId:'e1',classId:'own',studentId:'student-1',status:'approved',requestedBy:'parent',feePlan:'Retained'},{id:'other-request',enrollmentId:'e2',classId:'other',studentId:'student-2',status:'pending',requestedBy:'deleted'},{id:'mismatched-request',enrollmentId:'e2',classId:'own',studentId:'student-1',status:'withdrawn',requestedBy:'parent'},{id:'legacy-request',classId:'own',studentId:'student-1',status:'rejected',requestedBy:'parent'}],assignments:[{id:'UNRELATED'}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.operationsRead){optimized++;assert.equal(db.state.center.assignments,undefined);assert.equal(db.state.center.charges,undefined);for(const account of db.state.users.slice(1))assert.deepEqual(Object.keys(account).sort(),['id','username']);const user=db.state.users[0];if(flags.operationsRead.kind==='inbox')assert.ok(db.state.center.notifications.every(row=>row.recipientId===user?.id));if(['parent','student'].includes(user?.role)&&flags.operationsRead.kind==='deliveries')assert.ok(db.state.center.notificationDeliveries.every(row=>row.recipientId===user.id));if(['parent','student'].includes(user?.role))assert.ok(db.state.center.enrollmentRequests.every(row=>row.studentId==='student-1'));}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'operations-query-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,token,input)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};
 const paths=['/api/v1/notifications','/api/v1/notifications?recipientId=deleted&role=admin','/api/v1/notifications/options','/api/v1/notifications/preferences','/api/v1/notifications/preferences?userId=parent',...['','?branchId=a','?branchId=b','?branchId=empty','?branchId=missing'].map(q=>'/api/v1/notifications/settings'+q),...['','?current=2&pageSize=3','?current=999&pageSize=2','?current=-1&pageSize=0','?current=invalid&pageSize=999','?current=Infinity&pageSize=Infinity','?status=blocked','?status=suppressed&channel=push','?channel=zalo','?type=general','?type=missing','?recipientId=deleted&role=admin'].map(q=>'/api/v1/notifications/deliveries'+q),'/api/v1/enrollment-requests','/api/v1/enrollment-requests?studentId=student-2&role=admin'];const tokensByRole={};
 for(const role of roles){const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);tokensByRole[role]=tokens;for(const path of paths)assert.deepEqual(await request(0,path,tokens[0]),await request(1,path,tokens[1]),role+': '+path);}
 assert.deepEqual(await request(0,paths[0]),await request(1,paths[0]));
 const revoke=state=>{state.users.find(row=>row.role==='parent').studentIds=[];state.users.find(row=>row.role==='manager').branchIds=[];state.users.find(row=>row.role==='student').status='disabled';state.center.classes.find(row=>row.id==='own').teacherId='other-teacher';};await db.run(()=>{revoke(db.state);db.save();});revoke(sqlite.state);sqlite.save();for(const role of['parent','manager','teacher','student'])for(const path of['/api/v1/notifications','/api/v1/notifications/deliveries','/api/v1/enrollment-requests'])assert.deepEqual(await request(0,path,tokensByRole[role][0]),await request(1,path,tokensByRole[role][1]),role+': revoked '+path);
 const adminId=seed.users.find(row=>row.role==='admin').id;const expire=state=>state.sessions.filter(row=>row.userId===adminId).forEach(row=>row.expiresAt=0);await db.run(()=>{expire(db.state);db.save();});expire(sqlite.state);sqlite.save();for(const path of['/api/v1/notifications','/api/v1/enrollment-requests']){const actual=await request(0,path,tokensByRole.admin[0]);assert.equal(actual.status,401);assert.deepEqual(actual,await request(1,path,tokensByRole.admin[1]));}
 assert.equal(optimized,paths.length*6+15);assert.equal(optimized,159);for(const kind of['inbox','deliveries','requests','preferences','settings','options'])await assert.rejects(db.run(()=>db.save(),{operationsRead:{kind}}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('scoped workflow reads match SQLite for six roles, attendance privacy, lifecycle and makeup history',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'other-teacher',username:'other_teacher',role:'teacher'},{...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});
 const lesson=(id,classId,startsAt,active=true)=>({id,classId,topic:'Topic '+id,startsAt,endsAt:new Date(Date.parse(startsAt)+3600000).toISOString(),active});const entry=(studentId,status,note='')=>({studentId,name:'Saved '+studentId,status,note,lateMinutes:null,makeupBookingId:null,leaveReason:null});
 seed.center={branches:[{id:'a'},{id:'b'}],subjects:[{id:'s'}],courses:[{id:'course',subjectId:'s'}],classes:[{id:'own',name:'Own',branchId:'a',courseId:'course',teacherId:teacher.id,active:true},{id:'target-class',name:'Target',branchId:'a',courseId:'course',teacherId:'other-teacher',active:true},{id:'private',name:'Private',branchId:'b',courseId:'course',teacherId:'other-teacher',active:true},{id:'archived-class',name:'Archived',branchId:'a',courseId:'course',teacherId:teacher.id,active:false}],enrollments:[{id:'e1',classId:'own',studentId:'student-1',active:true,joinedAt:'2019-01-01T00:00:00Z',lifecycle:[{type:'pause',effectiveDate:'2030-01-02',resumeDate:'2030-01-04'},{type:'withdraw',effectiveDate:'2030-01-06'}]},{id:'e2',classId:'own',studentId:'student-2',active:true},{id:'e3',classId:'private',studentId:'student-2',active:true},{id:'e4',classId:'archived-class',studentId:'student-1',active:true}],sessions:[lesson('draft','own','2030-01-01T10:00:00Z'),lesson('final','own','2030-01-05T10:00:00Z'),lesson('paused','own','2030-01-03T10:00:00Z'),lesson('withdrawn','own','2030-01-07T10:00:00Z'),lesson('target','target-class','2030-01-05T13:00:00Z'),lesson('other','private','2030-01-01T10:00:00Z'),lesson('inactive','own','2030-01-08T10:00:00Z',false),lesson('archived-group','archived-class','2030-01-05T10:00:00Z')],attendance:[{sessionId:'draft',version:1,taughtContent:'DRAFT-CONTENT-SECRET',entries:[entry('student-1','absent','DRAFT-NOTE-SECRET'),entry('student-2','present','OTHER-STUDENT-SECRET')],finalizedAt:null,audit:[]},{sessionId:'final',version:2,taughtContent:'Published lesson',entries:[entry('student-1','excused','Own note'),entry('student-2','absent','OTHER-STUDENT-SECRET')],finalizedAt:'2030-01-05T12:00:00Z',audit:[{reason:'STAFF-AUDIT-SECRET'}]},{sessionId:'withdrawn',version:1,taughtContent:'Historical lesson',entries:[entry('student-1','excused')],finalizedAt:'2030-01-07T12:00:00Z',audit:[]},{sessionId:'inactive',entries:[entry('student-1','excused')],finalizedAt:'2030-01-08T12:00:00Z',audit:[]},{sessionId:'archived-group',entries:[entry('student-1','excused')],finalizedAt:'2030-01-05T12:00:00Z',audit:[]}],leaveRequests:[{id:'l1',studentId:'student-1',sessionId:'draft',status:'approved',reason:'Own reason'},{id:'l2',studentId:'student-2',sessionId:'draft',status:'approved',reason:'OTHER-LEAVE-SECRET'},{id:'l3',studentId:'student-1',sessionId:'other',status:'withdrawn',reason:'Retained outside-class reason'},{id:'l4',studentId:'student-2',sessionId:'other',status:'pending',reason:'Private'}],makeupBookings:[{id:'m1',studentId:'student-1',sourceSessionId:'final',targetSessionId:'target',status:'booked'},{id:'m2',studentId:'student-2',sourceSessionId:'other',targetSessionId:'draft',status:'booked'},{id:'m3',studentId:'student-1',sourceSessionId:'final',targetSessionId:'other',status:'cancelled'},{id:'m4',studentId:'student-1',sourceSessionId:'withdrawn',targetSessionId:'target',status:'completed'}],notifications:[{id:'UNRELATED'}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.workflowRead){optimized++;assert.ok(db.state.users.length<=1);assert.equal(db.state.center.notifications,undefined);assert.equal(db.state.center.assignments,undefined);assert.equal(db.state.center.charges,undefined);for(const student of db.state.students)assert.deepEqual(Object.keys(student).sort(),['fullName','id']);const user=db.state.users[0];if(['parent','student'].includes(user?.role)){assert.ok(db.state.center.attendance.every(row=>!row.audit&&row.entries.every(entry=>entry.studentId==='student-1')));assert.ok(db.state.center.leaveRequests.every(row=>row.studentId==='student-1'));assert.ok(db.state.center.makeupBookings.every(row=>row.studentId==='student-1'));for(const row of db.state.center.attendance)if(!row.finalizedAt){assert.deepEqual(row.entries,[]);assert.equal(row.taughtContent,'');}}}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'workflow-query-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,token,input)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};
 const paths=[...['draft','final','paused','withdrawn','target','other','inactive','archived-group','missing'].map(id=>'/api/v1/sessions/'+id+'/attendance'),...['leave-requests','makeup-bookings','makeup-absences'].flatMap(resource=>['/api/v1/'+resource,'/api/v1/'+resource+'?role=admin&studentId=student-2&branchId=b'])];const roles=['admin','manager','teacher','assistant','parent','student'],tokensByRole={};
 for(const role of roles){const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);tokensByRole[role]=tokens;for(const path of paths){const actual=await request(0,path,tokens[0]),expected=await request(1,path,tokens[1]);assert.deepEqual(actual,expected,role+': '+path);if(['parent','student'].includes(role)&&path.endsWith('/attendance')&&actual.status===200)for(const secret of['DRAFT-CONTENT-SECRET','DRAFT-NOTE-SECRET','OTHER-STUDENT-SECRET','OTHER-LEAVE-SECRET','STAFF-AUDIT-SECRET'])assert.ok(!JSON.stringify(actual.body).includes(secret));}}
 assert.deepEqual(await request(0,paths[0]),await request(1,paths[0]));const revoke=state=>{state.users.find(row=>row.role==='parent').studentIds=[];state.users.find(row=>row.role==='manager').branchIds=[];state.users.find(row=>row.role==='student').status='disabled';state.center.classes.find(row=>row.id==='own').teacherId='other-teacher';};await db.run(()=>{revoke(db.state);db.save();});revoke(sqlite.state);sqlite.save();for(const role of['parent','manager','teacher','student'])for(const path of['/api/v1/sessions/final/attendance','/api/v1/leave-requests','/api/v1/makeup-bookings','/api/v1/makeup-absences'])assert.deepEqual(await request(0,path,tokensByRole[role][0]),await request(1,path,tokensByRole[role][1]),role+': revoked '+path);
 const adminId=seed.users.find(row=>row.role==='admin').id;const expire=state=>state.sessions.filter(row=>row.userId===adminId).forEach(row=>row.expiresAt=0);await db.run(()=>{expire(db.state);db.save();});expire(sqlite.state);sqlite.save();for(const path of['/api/v1/sessions/final/attendance','/api/v1/makeup-bookings']){const actual=await request(0,path,tokensByRole.admin[0]);assert.equal(actual.status,401);assert.deepEqual(actual,await request(1,path,tokensByRole.admin[1]));}
 assert.equal(optimized,paths.length*6+19);assert.equal(optimized,109);for(const kind of['attendance','leave','bookings','absences'])await assert.rejects(db.run(()=>db.save(),{workflowRead:{kind,id:'draft'}}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('SQL makeup options preserve lifecycle, anonymous capacity and conflict rules against SQLite',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['source-class']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});
 const session=(id,classId,roomId,startsAt,topic='Algebra')=>({id,classId,roomId,startsAt,endsAt:new Date(Date.parse(startsAt)+3600000).toISOString(),topic,active:true});
 seed.center={branches:[{id:'a'},{id:'b'}],subjects:[{id:'s'}],courses:[{id:'course',subjectId:'s'},{id:'other-course',subjectId:'s'}],rooms:[{id:'room',branchId:'a',capacity:2,active:true},{id:'private-room',branchId:'b',capacity:10,active:true}],classes:[{id:'source-class',branchId:'a',courseId:'course',teacherId:teacher.id,name:'Source',capacity:10,active:true},{id:'target-class',branchId:'a',courseId:'course',teacherId:teacher.id,name:'Target',capacity:2,active:true},{id:'private-class',branchId:'b',courseId:'other-course',teacherId:teacher.id,name:'Private',capacity:10,active:true}],sessions:[session('source','source-class','room','2030-01-01T10:00:00Z'),session('another-source','source-class','room','2030-01-02T10:00:00Z'),session('target','target-class','room','2030-01-05T10:00:00Z',' aLgEbRa '),session('conflict','private-class','private-room','2030-01-05T10:00:00Z')],enrollments:[{id:'own',studentId:'student-1',classId:'source-class',active:true,joinedAt:'2010-01-01T00:00:00Z'},{id:'paused-seat',studentId:'student-2',classId:'target-class',active:true,lifecycle:[{requestId:'PRIVATE-CAPACITY',type:'pause',effectiveDate:'2030-01-02',resumeDate:'2030-01-06'}]},{id:'withdrawn-seat',studentId:'student-3',classId:'target-class',active:true,lifecycle:[{requestId:'PRIVATE-CAPACITY',type:'withdraw',effectiveDate:'2030-01-04'}]}],attendance:[{sessionId:'source',finalizedAt:'2030-01-01T12:00:00Z',taughtContent:'CONTENT-SECRET',audit:[{reason:'AUDIT-SECRET'}],entries:[{studentId:'student-1',status:'excused',makeupBookingId:null,note:'OWN-NOTE-SECRET'},{studentId:'student-2',status:'excused',note:'OTHER-NOTE-SECRET'}]}],makeupBookings:[],notifications:[{id:'UNRELATED'}]};const original=structuredClone(seed.center);
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.workflowRead?.kind==='options'){optimized++;assert.ok(db.state.users.length<=1);assert.deepEqual(db.state.students,[]);assert.equal(db.state.center.notifications,undefined);for(const row of db.state.center.enrollments)if(row.studentId!=='student-1'){assert.equal(row.studentId,undefined);assert.equal(row.id,undefined);assert.ok(!JSON.stringify(row).includes('PRIVATE-CAPACITY'));}for(const row of db.state.center.attendance){assert.equal(row.audit,undefined);assert.equal(row.taughtContent,undefined);assert.ok(row.entries.every(entry=>entry.studentId==='student-1'&&!entry.note));}for(const row of db.state.center.makeupBookings)assert.equal(row.createdBy,undefined);}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'makeup-options-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,token,input)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};const tokensByRole={};const path='/api/v1/makeup-options?studentId=student-1&sourceSessionId=source';
 for(const role of['admin','manager','teacher','assistant','parent','student']){const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);tokensByRole[role]=tokens;const actual=await request(0,path,tokens[0]);assert.deepEqual(actual,await request(1,path,tokens[1]));assert.equal(actual.status,['parent','student'].includes(role)?200:403);if(actual.status===200)assert.deepEqual(actual.body.data.map(row=>row.id),['target']);}
 assert.deepEqual(await request(0,path),await request(1,path));
 const target=center=>center.sessions.find(row=>row.id==='target'),group=center=>center.classes.find(row=>row.id==='target-class');const booking=(status='booked',studentId='student-4',sourceSessionId='another-source',targetSessionId='target')=>({id:'booking',studentId,sourceSessionId,targetSessionId,status});
 const cases=[['room-full',c=>c.rooms[0].capacity=1,200,0],['class-full',c=>group(c).capacity=1,200,0],['paused-source',c=>c.enrollments[0].lifecycle=[{type:'pause',effectiveDate:'2030-01-04',resumeDate:'2030-01-06'}],200,0],['withdrawn-source',c=>c.enrollments[0].lifecycle=[{type:'withdraw',effectiveDate:'2030-01-04'}],200,0],['not-joined',c=>c.enrollments[0].joinedAt='2030-01-06T00:00:00Z',200,0],['already-enrolled',c=>c.enrollments.push({id:'target-own',studentId:'student-1',classId:'target-class',active:true}),200,0],['regular-conflict',c=>c.enrollments.push({id:'conflict-own',studentId:'student-1',classId:'private-class',active:true}),200,0],['inactive-conflict',c=>{c.enrollments.push({id:'conflict-own',studentId:'student-1',classId:'private-class',active:true});c.sessions.find(row=>row.id==='conflict').active=false;},200,1],['reserved-conflict',c=>c.makeupBookings.push(booking('booked','student-1','another-source','conflict')),200,0],['cancelled-reservation',c=>c.makeupBookings.push(booking('cancelled','student-1','another-source','conflict')),200,1],['completed-source',c=>c.makeupBookings.push(booking('completed','student-1','source')),200,0],['cancelled-source',c=>c.makeupBookings.push(booking('cancelled','student-1','source')),200,1],['finalized-target',c=>c.attendance.push({sessionId:'target',finalizedAt:'2030-01-05T12:00:00Z',entries:[]}),200,0],['unexcused',c=>c.attendance[0].entries[0].status='absent',400,0],['makeup-original',c=>c.attendance[0].entries[0].makeupBookingId='previous',400,0],['source-inactive',c=>c.sessions[0].active=false,400,0],['source-class-inactive',c=>c.classes[0].active=false,400,0],['target-inactive',c=>target(c).active=false,200,0],['room-inactive',c=>c.rooms[0].active=false,200,0],['class-inactive',c=>group(c).active=false,200,0],['topic-mismatch',c=>target(c).topic='Geometry',200,0],['course-mismatch',c=>group(c).courseId='other-course',200,0],['branch-mismatch',c=>group(c).branchId='b',200,0],['past-target',c=>{target(c).startsAt='2020-01-01T00:00:00Z';target(c).endsAt='2020-01-01T01:00:00Z';},200,0],['reserved-seat',c=>c.makeupBookings.push(booking()),200,0],['cancelled-seat',c=>c.makeupBookings.push(booking('cancelled')),200,1],['withdrawn-capacity',c=>{c.rooms[0].capacity=1;group(c).capacity=1;c.enrollments[1].lifecycle=[{type:'withdraw',effectiveDate:'2030-01-04'}];},200,1],['null-lifecycle',c=>c.enrollments[1].lifecycle=null,200,1]];
 for(const[name,mutate,status,count]of cases){const center=structuredClone(original);mutate(center);await db.run(()=>{db.state.center=structuredClone(center);db.save();});sqlite.state.center=structuredClone(center);sqlite.save();for(const role of['parent','student']){const actual=await request(0,path,tokensByRole[role][0]);assert.deepEqual(actual,await request(1,path,tokensByRole[role][1]),name+': '+role);assert.equal(actual.status,status,name);if(status===200)assert.equal(actual.body.data.length,count,name);}}
 for(const suffix of['','?studentId=student-2&sourceSessionId=source','?studentId=student-1&sourceSessionId=missing','?studentId=student-1&sourceSessionId=source&role=admin']){const url='/api/v1/makeup-options'+suffix;assert.deepEqual(await request(0,url,tokensByRole.parent[0]),await request(1,url,tokensByRole.parent[1]));}
 assert.equal(optimized,67);await assert.rejects(db.run(()=>db.save(),{workflowRead:{kind:'options',studentId:'student-1',sourceSessionId:'source'}}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('SQL attendance reports match SQLite for scope, dates, historical roster and private-field projection',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'other-teacher',username:'other_teacher',role:'teacher'},{...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});const entry=(studentId,status,extra={})=>({studentId,status,note:'NOTE-SECRET',...extra});
 seed.center={branches:[{id:'a',name:'A'},{id:'b',name:'B'}],classes:[{id:'own',name:'Own',branchId:'a',teacherId:teacher.id,active:true},{id:'other',name:'Other',branchId:'b',teacherId:'other-teacher',active:true},{id:'empty',name:'Empty',branchId:'a',teacherId:teacher.id,active:true},{id:'archived',name:'Archived',branchId:'a',teacherId:teacher.id,active:false}],enrollments:[{id:'e1',classId:'own',studentId:'student-1',active:false,lifecycle:[{type:'withdraw',effectiveDate:'2020-01-01'}]},{id:'e2',classId:'own',studentId:'student-2',active:true},{id:'e3',classId:'other',studentId:'student-2',active:true},{id:'e4',classId:'archived',studentId:'student-1',active:false}],sessions:[{id:'draft',classId:'own',topic:'Draft',startsAt:'2030-01-01T18:00:00Z',active:true},{id:'final',classId:'own',topic:'Published',startsAt:'2030-01-01T18:00:00Z',active:false},{id:'private',classId:'other',topic:'Private',startsAt:'2030-01-03T10:00:00+07:00',active:true},{id:'archived-session',classId:'archived',topic:'History',startsAt:'2030-01-01T10:00:00+07:00',active:false}],attendance:[{sessionId:'draft',finalizedAt:null,taughtContent:'DRAFT-CONTENT-SECRET',entries:[entry('student-1','absent')]},{sessionId:'final',finalizedAt:'2030-01-02T00:00:00Z',taughtContent:'CONTENT-SECRET',audit:[{reason:'AUDIT-SECRET'}],entries:[entry('student-1','present'),entry('student-2','late',{lateMinutes:5}),entry('student-3','excused'),entry('student-4','absent',{makeupBookingId:'old-makeup'})]},{sessionId:'private',finalizedAt:'2030-01-03T12:00:00Z',entries:[entry('student-1','present'),entry('student-2','excused')]},{sessionId:'archived-session',finalizedAt:'2030-01-01T12:00:00Z',entries:[entry('student-1','absent')]}],notifications:[{id:'UNRELATED'}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.workflowRead?.kind==='report'){optimized++;assert.ok(db.state.users.length<=1);assert.equal(db.state.center.notifications,undefined);assert.equal(db.state.center.charges,undefined);for(const row of db.state.center.attendance){assert.ok(row.finalizedAt);assert.equal(row.audit,undefined);assert.equal(row.taughtContent,undefined);assert.ok(row.entries.every(entry=>!entry.note));}if(['parent','student'].includes(db.state.users[0]?.role))assert.ok(db.state.center.attendance.every(row=>row.entries.every(entry=>entry.studentId==='student-1')));for(const student of db.state.students)assert.deepEqual(Object.keys(student).sort(),['fullName','id']);}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'attendance-report-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,token,input)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};
 const base='/api/v1/reports/attendance',paths=['','?classId=own','?classId=other','?classId=empty','?classId=archived','?classId=missing','?studentId=student-1','?studentId=student-2','?studentId=student-3','?studentId=missing','?branchId=a','?branchId=b','?branchId=missing','?from=2030-01-02','?to=2030-01-01','?from=2030-01-02&to=2030-01-02','?from=invalid','?from=2030-02-30','?from=2030-01-03&to=2030-01-01'].map(query=>base+query),tokensByRole={};
 for(const role of['admin','manager','teacher','assistant','parent','student']){const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);tokensByRole[role]=tokens;for(const path of paths){const actual=await request(0,path,tokens[0]);assert.deepEqual(actual,await request(1,path,tokens[1]),role+': '+path);if(actual.status===200)for(const secret of['NOTE-SECRET','AUDIT-SECRET','CONTENT-SECRET'])assert.ok(!JSON.stringify(actual.body).includes(secret));}}
 const day=await request(0,base+'?from=2030-01-02&to=2030-01-02',tokensByRole.admin[0]);assert.equal(day.body.data.summary.total,4);assert.equal(day.body.data.summary.attendanceRate,50);assert.equal(day.body.data.entries.filter(row=>row.makeup).length,1);assert.deepEqual(await request(0,base),await request(1,base));
 const revoke=state=>{state.users.find(row=>row.role==='parent').studentIds=[];state.users.find(row=>row.role==='manager').branchIds=[];state.users.find(row=>row.role==='student').status='disabled';state.center.classes.find(row=>row.id==='own').teacherId='other-teacher';};await db.run(()=>{revoke(db.state);db.save();});revoke(sqlite.state);sqlite.save();for(const role of['parent','manager','teacher','student'])for(const path of[base,base+'?classId=own'])assert.deepEqual(await request(0,path,tokensByRole[role][0]),await request(1,path,tokensByRole[role][1]));
 const adminId=seed.users.find(row=>row.role==='admin').id;const expire=state=>state.sessions.filter(row=>row.userId===adminId).forEach(row=>row.expiresAt=0);await db.run(()=>{expire(db.state);db.save();});expire(sqlite.state);sqlite.save();const expired=await request(0,base,tokensByRole.admin[0]);assert.equal(expired.status,401);assert.deepEqual(expired,await request(1,base,tokensByRole.admin[1]));assert.equal(optimized,125);await assert.rejects(db.run(()=>db.save(),{workflowRead:{kind:'report'}}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('SQL delivery pagination hydrates only the requested page and matches legacy filtered totals',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'other-teacher',username:'other_teacher',role:'teacher'},{...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1']});const student=seed.users.find(row=>row.role==='student');
 seed.center={branches:[{id:'a'},{id:'b'}],classes:[{id:'own',branchId:'a',teacherId:teacher.id,name:'Own'},{id:'other',branchId:'b',teacherId:'other-teacher',name:'Other'}],notificationEvents:[],notificationDeliveries:[]};
 for(let index=0;index<240;index++){const ownClass=index%3!==0,recipient=['parent',student.id,teacher.id,'manager','deleted'][index%5],channel=['in_app','zalo','push'][index%3];seed.center.notificationEvents.push({id:'event-'+index,type:['general','finance','quiz','attendance'][index%4],key:'key-'+index,studentId:index%2?'student-2':'student-1',classId:ownClass?'own':'other',branchId:ownClass?'a':'b',message:'Event '+index});seed.center.notificationDeliveries.push({id:'delivery-'+index,eventId:'event-'+index,recipientId:recipient,channel,status:['delivered','blocked','suppressed'][index%3],revision:1,attempts:[{id:'attempt-'+index}]});}
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.operationsRead?.kind==='deliveries'){optimized++;assert.ok(db.state.center.notificationDeliveries.length<=100);if(db.deliveryPage){assert.ok(db.state.center.notificationDeliveries.length<=db.deliveryPage.pageSize);assert.ok(db.state.center.notificationEvents.length<=db.state.center.notificationDeliveries.length);assert.ok(db.state.students.length<=db.state.center.notificationDeliveries.length);if(!db.state.center.notificationDeliveries.length){assert.deepEqual(db.state.students,[]);assert.equal(db.state.users.length<=1,true);}}}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'delivery-page-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,token,input)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{method:input?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return{status:response.status,body:await response.json()};};
 const base='/api/v1/notifications/deliveries',queries=['','?current=1&pageSize=7','?current=2&pageSize=7','?current=34&pageSize=7','?current=35&pageSize=7','?current=999','?current=Infinity','?current=1e309','?current=1e100','?current=9223372036854775807','?current=2.9&pageSize=7.9','?current=-Infinity&pageSize=Infinity','?current=invalid&pageSize=0.5','?pageSize=0','?pageSize=0.9','?pageSize=-Infinity','?pageSize=NaN','?pageSize=1e309','?status=blocked','?channel=zalo&type=general','?status=delivered&channel=in_app&type=finance','?status=none','?status=%00','?channel=%00','?type=%00','?status=%27%20OR%201%3D1--','?current=2&pageSize=3&status=suppressed','?type=quiz&current=2&pageSize=5','?status=','?current=0x10&pageSize=0x10'];
 for(const role of['admin','manager','teacher','assistant','parent','student']){const tokens=[];for(let index=0;index<2;index++)tokens.push((await request(index,'/api/auth/login',undefined,{username:role,password:'123456'})).body.data.token);for(const query of queries){const actual=await request(0,base+query,tokens[0]);assert.deepEqual(actual,await request(1,base+query,tokens[1]),role+': '+query);if(role==='admin'&&!query){assert.equal(actual.body.data.total,240);assert.equal(actual.body.data.list.length,20);assert.equal(actual.body.data.list[0].id,'delivery-239');}if(role==='admin'&&query==='?current=35&pageSize=7'){assert.equal(actual.body.data.total,240);assert.equal(actual.body.data.list.length,2);}if(role==='admin'&&query==='?current=999'){assert.equal(actual.body.data.total,240);assert.deepEqual(actual.body.data.list,[]);}}}
 assert.equal(optimized,180);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('minimal identity and student reads preserve six-role scope without unrelated center hydration',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1','student-2']});
 const roles=['admin','manager','teacher','assistant','parent','student'],tokens=Object.fromEntries(roles.map(role=>[role,createHash('sha256').update('minimal-scope-'+role).digest('hex')]));seed.sessions=roles.map(role=>({key:createHash('sha256').update(tokens[role]).digest('hex'),userId:seed.users.find(row=>row.role===role).id,expiresAt:Date.now()+600000}));
 seed.center={branches:[{id:'a'},{id:'b'}],classes:[{id:'own',branchId:'a',teacherId:teacher.id,active:true},{id:'other',branchId:'b',teacherId:teacher.id,active:true},{id:'archived',branchId:'a',teacherId:teacher.id,active:false}],enrollments:[{id:'e1',classId:'own',studentId:'student-1',active:true,lifecycle:[{type:'pause',effectiveDate:'2020-01-01',resumeDate:'2099-01-01'}]},{id:'e2',classId:'own',studentId:'student-2',active:false},{id:'e3',classId:'other',studentId:'student-2',active:true},{id:'e4',classId:'own',studentId:'student-3',active:true,lifecycle:[{type:'withdraw',effectiveDate:'2020-01-01'}]},{id:'e5',classId:'archived',studentId:'student-4',active:true}],assignments:[{id:'private-assignment',classId:'other',title:'PRIVATE'}],notificationEvents:[{id:'private-event',message:'PRIVATE'}],charges:[{id:'private-charge',classId:'other',studentId:'student-2',amount:1000}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.identityReadsOnly&&!flags.centerRead&&!flags.financeRead&&!flags.learningRead&&!flags.operationsRead&&!flags.workflowRead){optimized++;assert.ok(db.state.users.length<=1);assert.ok(db.state.sessions.length<=1);assert.throws(()=>db.state.students,/hydration is disabled/);assert.deepEqual(Object.keys(db.state.center).sort(),['classes','enrollments']);const user=db.state.users[0];if(flags.studentReadsOnly&&['manager','assistant'].includes(user?.role)){for(const group of db.state.center.classes)assert.deepEqual(Object.keys(group).sort(),['branchId','id']);for(const enrollment of db.state.center.enrollments)assert.deepEqual(Object.keys(enrollment).sort(),['active','classId','studentId']);}else{assert.deepEqual(db.state.center.classes,[]);assert.deepEqual(db.state.center.enrollments,[]);}}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'student-hydration-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const request=async(index,path,role)=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}${path}`,{headers:role?{authorization:'Bearer '+tokens[role]}:{}});return{status:response.status,body:await response.json()};};
 const paths=['/api/auth/me','/api/auth/me?userId=admin&role=admin','/api/students','/api/students?current=2&pageSize=2','/api/students?search=SV2024&pageSize=1','/api/students?status=active&major=Computer%20Science','/api/students?role=admin&branchId=b&studentId=student-2','/api/students/me',...['student-1','student-2','student-3','student-4','missing'].map(id=>'/api/students/'+id)];
 for(const role of roles)for(const path of paths){const actual=await request(0,path,role);assert.deepEqual(actual,await request(1,path,role),role+': '+path);if(path==='/api/students'&&['manager','assistant'].includes(role))assert.deepEqual(actual.body.data.list.map(row=>row.id),role==='manager'?['student-1','student-3','student-4']:['student-1','student-3','student-4'].filter(id=>id!=='student-4'));}
 assert.deepEqual(await request(0,'/api/auth/me'),await request(1,'/api/auth/me'));
 const change=state=>{state.users.find(row=>row.role==='manager').branchIds=['b'];state.users.find(row=>row.role==='assistant').classIds=[];state.users.find(row=>row.role==='parent').studentIds=['student-2'];state.users.find(row=>row.role==='student').studentId='student-2';const account=state.users.find(row=>row.id===teacher.id);account.role='parent';account.studentIds=['student-2'];};await db.run(()=>{change(db.state);db.save();});change(sqlite.state);sqlite.save();for(const role of['manager','assistant','parent','student','teacher'])for(const path of['/api/auth/me','/api/students','/api/students/student-1','/api/students/student-2','/api/students/me'])assert.deepEqual(await request(0,path,role),await request(1,path,role),role+': changed '+path);
 const disable=state=>{state.users.find(row=>row.id===teacher.id).status='disabled';};await db.run(()=>{disable(db.state);db.save();});disable(sqlite.state);sqlite.save();for(const path of['/api/auth/me','/api/students/student-2']){const actual=await request(0,path,'teacher');assert.equal(actual.status,401);assert.deepEqual(actual,await request(1,path,'teacher'));}
 const adminId=seed.users.find(row=>row.role==='admin').id;const expire=state=>state.sessions.filter(row=>row.userId===adminId).forEach(row=>row.expiresAt=0);await db.run(()=>{expire(db.state);db.save();});expire(sqlite.state);sqlite.save();for(const path of['/api/auth/me','/api/students']){const actual=await request(0,path,'admin');assert.equal(actual.status,401);assert.deepEqual(actual,await request(1,path,'admin'));}assert.equal(optimized,108);
 await assert.rejects(db.run(()=>db.save(),{identityReadsOnly:true}),/cannot write/);await assert.rejects(db.run(()=>db.save(),{studentReadsOnly:true}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('report options use minimal scoped metadata and preserve six-role historical and linked-student choices',enabled,async t=>{
 const seed=initialState(null,{}),teacher=seed.users.find(row=>row.role==='teacher');seed.users.push({...teacher,id:'manager',username:'manager',role:'manager',branchIds:['a']},{...teacher,id:'assistant',username:'assistant',role:'assistant',classIds:['own']},{...teacher,id:'parent',username:'parent',role:'parent',studentIds:['student-1','student-3']});const roles=['admin','manager','teacher','assistant','parent','student'];const tokens=Object.fromEntries(roles.map(role=>[role,createHash('sha256').update('report-options-'+role).digest('hex')]));seed.sessions=roles.map(role=>({key:createHash('sha256').update(tokens[role]).digest('hex'),userId:seed.users.find(row=>row.role===role).id,expiresAt:Date.now()+600000}));
 seed.center={branches:[{id:'a',name:'A'},{id:'b',name:'B'},{id:'empty',name:'Empty'}],classes:[{id:'own',name:'Own',branchId:'a',teacherId:teacher.id,active:false},{id:'other',name:'Other',branchId:'b',teacherId:'manager',active:true},{id:'empty',name:'Empty',branchId:'a',teacherId:teacher.id,active:true}],enrollments:[{id:'e1',classId:'own',studentId:'student-1',active:false,lifecycle:[{type:'withdraw',effectiveDate:'2020-01-01'}]},{id:'e2',classId:'other',studentId:'student-2',active:true}],notifications:[{id:'PRIVATE'}],assignments:[{id:'PRIVATE'}]};
 const{db}=await fixture(t,()=>structuredClone(seed));let optimized=0;const run=db.run.bind(db);db.run=(work,flags)=>run(()=>{if(flags?.learningRead?.kind==='report-options'){optimized++;assert.ok(db.state.users.length<=1);assert.deepEqual(Object.keys(db.state.center).sort(),['branches','classes','enrollments']);for(const row of db.state.students)assert.deepEqual(Object.keys(row).sort(),['fullName','id']);for(const row of db.state.center.enrollments)assert.deepEqual(Object.keys(row).sort(),['classId','studentId']);}return work();},flags);
 const directory=mkdtempSync(join(tmpdir(),'report-options-parity-')),sqlite=openDatabase(join(directory,'source.sqlite'));Object.assign(sqlite.state,structuredClone(seed));sqlite.save();const servers=[createApplication({database:db}),createApplication({database:sqlite})];
 try{for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}const get=async(index,role,suffix='')=>{const response=await fetch(`http://127.0.0.1:${servers[index].address().port}/api/v1/reports/options${suffix}`,{headers:role?{authorization:'Bearer '+tokens[role]}:{}});return{status:response.status,body:await response.json()};};for(const role of roles)for(const suffix of['','?role=admin&studentId=student-2&branchId=b']){const actual=await get(0,role,suffix);assert.deepEqual(actual,await get(1,role,suffix));if(role==='parent')assert.deepEqual(actual.body.data.students.map(row=>row.id),['student-1','student-3']);if(role==='manager')assert.deepEqual(actual.body.data.students.map(row=>row.id),['student-1']);}assert.deepEqual(await get(0),await get(1));
 const revoke=state=>{state.users.find(row=>row.role==='manager').branchIds=[];state.users.find(row=>row.role==='assistant').classIds=[];state.users.find(row=>row.role==='parent').studentIds=[];state.users.find(row=>row.role==='student').studentId='student-2';state.center.classes[0].teacherId='manager';};await db.run(()=>{revoke(db.state);db.save();});revoke(sqlite.state);sqlite.save();for(const role of roles)assert.deepEqual(await get(0,role),await get(1,role));const adminId=seed.users.find(row=>row.role==='admin').id;const expire=state=>state.sessions.filter(row=>row.userId===adminId).forEach(row=>row.expiresAt=0);await db.run(()=>{expire(db.state);db.save();});expire(sqlite.state);sqlite.save();assert.equal((await get(0,'admin')).status,401);assert.deepEqual(await get(0,'admin'),await get(1,'admin'));assert.equal(optimized,21);await assert.rejects(db.run(()=>db.save(),{learningRead:{kind:'report-options'}}),/cannot write/);
 }finally{for(const server of servers){server.closeAllConnections();server.close();await server.databaseClosed;}rmSync(directory,{recursive:true,force:true});}
});

test('concurrent account, tuition and attendance transactions publish consistent snapshots', enabled, async t => {
  const seed = initialState(null, {});
  seed.center = {
    branches: [{ id: 'branch' }],
    classes: [{ id: 'class', branchId: 'branch', teacherId: seed.users[1].id }],
    sessions: [{ id: 'lesson', classId: 'class' }],
    charges: [{ id: 'charge', classId: 'class', studentId: 'student-1', amount: 1000, revision: 0 }],
    attendance: [{ sessionId: 'lesson', version: 0, entries: [] }],
  };
  seed.users[0].lastLogin = '0';
  const { db, options } = await fixture(t, () => structuredClone(seed));
  const peer = await openPostgresDatabase(options);
  const backup = new pg.Client({ connectionString: options.connectionString });
  const { readPostgresSnapshot } = await import('../src/infrastructure/database/postgres-students.mjs');
  await backup.connect();
  const versions = state => [Number(state.users.find(row => row.id === seed.users[0].id).lastLogin),
    state.center.charges[0].revision, state.center.attendance[0].version];
  const advance = adapter => {
    const next = versions(adapter.state)[0] + 1;
    adapter.state.users.find(row => row.id === seed.users[0].id).lastLogin = String(next);
    adapter.state.center.charges[0].revision = next;
    adapter.state.center.attendance[0].version = next;
    adapter.save();
  };
  try {
    await backup.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const before = await readPostgresSnapshot(backup, options.schema);
    assert.deepEqual(versions(before), [0, 0, 0]);
    const outcomes = await Promise.allSettled(Array.from({ length: 24 }, (_, i) => {
      const adapter = i % 2 ? peer : db;
      if (i % 3 !== 0) return adapter.run(() => {
        const current = versions(adapter.state);
        assert.deepEqual(current, Array(3).fill(current[0]));
      });
      return adapter.run(() => {
        advance(adapter);
        if (i === 12) adapter.state.center.charges[0].studentId = 'missing';
      });
    }));
    for (const [i, outcome] of outcomes.entries()) {
      if (i === 12) {
        assert.equal(outcome.status, 'rejected');
        assert.equal(outcome.reason.code, '23503');
      } else assert.equal(outcome.status, 'fulfilled', String(outcome.reason));
    }
    assert.deepEqual(await readPostgresSnapshot(backup, options.schema), before);
    await backup.query('COMMIT');
    assert.deepEqual(await peer.run(() => versions(peer.state)), [7, 7, 7]);
    await backup.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    assert.deepEqual(versions(await readPostgresSnapshot(backup, options.schema)), [7, 7, 7]);
    await backup.query('COMMIT');
  } finally {
    await backup.end();
    await peer.close();
  }
});

test('scoped read sees one snapshot while a writer holds and releases the root lock', enabled, async t => {
  const { db, options } = await fixture(t, () => initialState(null, {}));
  const writer = new pg.Client({ connectionString: options.connectionString });
  await writer.connect();
  try {
    await writer.query('BEGIN');
    await writer.query(`SELECT id FROM "${options.schema}".app_state WHERE id=1 FOR UPDATE`);
    await writer.query(`UPDATE "${options.schema}".students SET profile=jsonb_set(profile,'{fullName}',to_jsonb('QA committed name'::text)) WHERE id='student-1'`);
    await db.run(async () => {
      const first = await db.studentReader.find('student-1');
      assert.notEqual(first.fullName, 'QA committed name');
      await writer.query('COMMIT');
      assert.deepEqual(await db.studentReader.find('student-1'), first);
    }, { studentReadsOnly: true });
    assert.equal((await db.run(() => db.studentReader.find('student-1'), { studentReadsOnly: true })).fullName, 'QA committed name');
  } finally {
    await writer.end();
  }
});
