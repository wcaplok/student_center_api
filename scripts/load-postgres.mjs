import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { createApplication } from '../src/app.mjs';
import { openPostgresDatabase } from '../src/infrastructure/database/postgres.mjs';
import { initialState } from '../src/infrastructure/database/initial-state.mjs';

// Always owns a NEW local cluster. Never accepts a database URL or HTTP target.
const bin = process.env.PG_QA_BIN || 'C:/Program Files/PostgreSQL/18/bin';
const executable = name => join(bin, name + (process.platform === 'win32' ? '.exe' : ''));
for (const name of ['initdb', 'pg_ctl']) assert.ok(existsSync(executable(name)), `Missing PostgreSQL executable: ${name}; set PG_QA_BIN`);
const students = Number(process.env.PG_LOAD_STUDENTS || 2000);
const total = Number(process.env.PG_LOAD_REQUESTS || 500);
const concurrency = Number(process.env.PG_LOAD_CONCURRENCY || 20);
assert.ok(Number.isInteger(students) && students >= 8 && students <= 10000, 'Use 8..10000 students');
assert.ok(Number.isInteger(total) && total >= 10 && total <= 10000, 'Use 10..10000 requests');
assert.ok(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 100, 'Use 1..100 workers');
const directory = mkdtempSync(join(tmpdir(), 'center-pg-load-'));
const cluster = join(directory, 'cluster');
const servers = [], databases = [];
let running = false;
function command(name, args) {
  const result = spawnSync(executable(name), args, { encoding: 'utf8', timeout: 60000 });
  if (result.status !== 0) throw Error(`${name} failed: ${result.error?.message || result.stderr || result.stdout}`);
}
try {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  command('initdb', ['-D', cluster, '-U', 'load_qa', '--auth=trust', '--no-locale', '-E', 'UTF8']);
  // Bind to loopback only; trust auth is restricted to this disposable local cluster.
  running = true;
  command('pg_ctl', ['-D', cluster, '-l', join(directory, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start']);
  const connectionString = `postgresql://load_qa@127.0.0.1:${port}/postgres`;
  const seed = initialState(undefined, {});
  const template = seed.students[0];
  seed.students = Array.from({ length: students }, (_, i) => ({ ...template, id: `student-${i + 1}`, studentCode: `QA${i + 1}`, email: `qa${i + 1}@example.invalid` }));
  for (let i = 0; i < 2; i++) {
    const database = await openPostgresDatabase({ connectionString, initialStateFactory: () => seed });
    databases.push(database);
    const server = createApplication({ database });
    servers.push(server);
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
  }
  const bases = servers.map(server => `http://127.0.0.1:${server.address().port}`);
  async function request(index, path, method = 'GET', input, token) {
    const response = await fetch(bases[index % 2] + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, ...(input ? { body: JSON.stringify(input) } : {}), signal: AbortSignal.timeout(30000) });
    return { status: response.status, body: await response.json() };
  }
  const tokens = {};
  for (const username of ['admin', 'teacher', 'student']) {
    const result = await request(0, '/api/auth/login', 'POST', { username, password: '123456' });
    assert.equal(result.status, 200); tokens[username] = result.body.data.token;
  }
  assert.equal((await request(1, '/api/students/student-2', 'GET', undefined, tokens.student)).status, 403);
  const durations = [], created = new Map(), errors = {};
  let next = 0, failures = 0;
  const started = performance.now();
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (next < total) {
      const index = next++, start = performance.now();
      try {
        const kind = index % 5;
        if (kind === 0) {
          const code = `LOAD${index}`;
          const result = await request(index, '/api/students', 'POST', { ...template, studentCode: code, email: `${code}@example.invalid` }, tokens.admin);
          assert.equal(result.status, 200); assert.equal(result.body.data.studentCode, code);
          created.set(code, result.body.data.id);
        } else if (kind === 1) {
          const result = await request(index, '/api/students/me?studentId=student-2', 'GET', undefined, tokens.student);
          assert.equal(result.status, 200); assert.equal(result.body.data.id, 'student-1');
        } else if (kind === 2) {
          const result = await request(index, '/api/students', 'POST', template, index % 2 ? tokens.teacher : tokens.student);
          assert.equal(result.status, 403);
        } else {
          const result = await request(index, '/api/students?pageSize=20', 'GET', undefined, tokens.admin);
          assert.equal(result.status, 200); assert.ok(result.body.data.list.length > 0 && result.body.data.list.length <= 20); assert.ok(result.body.data.total >= students);
        }
      } catch (error) { failures++; const category = `kind-${index % 5}:${error.code || error.name}`; errors[category] = (errors[category] || 0) + 1; }
      durations.push(performance.now() - start);
    }
  }));
  const seconds = (performance.now() - started) / 1000;
  // Race for the same business key across both APIs: exactly one commit.
  const race = await Promise.all(Array.from({ length: 10 }, (_, index) => request(index, '/api/students', 'POST', { ...template, studentCode: 'RACE', email: 'race@example.invalid' }, tokens.admin)));
  assert.equal(race.filter(result => result.status === 200).length, 1);
  assert.equal(race.filter(result => result.status === 409).length, 9);
  assert.equal(failures, 0, JSON.stringify(errors));
  assert.equal(created.size, Math.ceil(total / 5));
  // Close both API instances, reopen storage and verify every acknowledged write.
  for (const server of servers) { server.close(); await server.databaseClosed; }
  const reopened = await openPostgresDatabase({ connectionString });
  try {
    await reopened.run(() => {
      const rows = reopened.state.students;
      assert.equal(rows.length, students + created.size + 1);
      assert.equal(new Set(rows.map(row => row.studentCode)).size, rows.length);
      for (const [code, id] of created) assert.ok(rows.some(row => row.studentCode === code && row.id === id));
    });
  } finally { await reopened.close(); }
  durations.sort((a, b) => a - b);
  const p = fraction => +durations[Math.ceil(fraction * durations.length) - 1].toFixed(2);
  console.log(JSON.stringify({ workload: 'two APIs, 20% creates / 40% admin reads / 20% own-scope reads / 20% denied writes', students, requests: total, concurrency, failures, acknowledgedCreates: created.size, duplicateRace: '1 success / 9 conflicts', restartVerification: 'passed', elapsedSeconds: +seconds.toFixed(3), requestsPerSecond: +(total / seconds).toFixed(2), p50Ms: p(0.5), p95Ms: p(0.95), p99Ms: p(0.99) }));
} finally {
  try {
    for (const server of servers) if (server.listening) { server.closeAllConnections(); server.close(); await server.databaseClosed; }
    for (const database of databases) await database.close();
  } finally {
    if (running) {
      // Stop must succeed before deleting the exact temporary directory we created.
      command('pg_ctl', ['-D', cluster, '-m', 'fast', '-w', 'stop']);
      running = false;
    }
    rmSync(directory, { recursive: true, force: true });
  }
}
