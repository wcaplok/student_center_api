import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApplication } from '../src/app.mjs';

test('liveness survives database failure, readiness returns sanitized 503, and logs exclude private input', async t => {
  let fail = false, calls = 0;
  const logs = [];
  const database = { run: async work => { calls++; if (fail) throw Error('private-db-credential'); return work(); }, close() {} };
  const server = createApplication({ database, requestLogger: entry => logs.push(entry) });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.close(); await server.databaseClosed; });
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(url + '/api/health')).status, 200);
  fail = true;
  const before = calls;
  const live = await fetch(url + '/api/health/live?secret=private-query', { headers: { authorization: 'Bearer private-token', 'x-request-id': 'forged-id' } });
  assert.equal(live.status, 200); assert.equal(calls, before);
  const ready = await fetch(url + '/api/health');
  assert.equal(ready.status, 503);
  assert.equal((await ready.json()).message, 'Service unavailable');
  fail = false;
  assert.equal((await fetch(url + '/api/health')).status, 200);
  assert.equal((await fetch(url + '/api/health/live', { headers: { origin: 'https://untrusted.example' } })).status, 403);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(logs.length, 5);
  assert.equal(logs[1].requestId, live.headers.get('x-request-id'));
  assert.match(logs[1].requestId, /^[a-f0-9-]{36}$/);
  assert.equal(new Set(logs.map(entry => entry.requestId)).size, 5);
  assert.ok(logs.every(entry => entry.durationMs >= 0));
  assert.doesNotMatch(JSON.stringify(logs), /private-|forged-id|secret/);
});

// A readiness check must touch SQLite, rather than only inspecting cached state.
test('SQLite readiness detects a closed storage handle', async t => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { openDatabase } = await import('../src/infrastructure/database/sqlite.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'center-readiness-'));
  const db = openDatabase(join(directory, 'database.sqlite'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.doesNotThrow(() => db.check());
  db.close();
  assert.throws(() => db.check());
});
