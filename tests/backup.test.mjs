import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { readSnapshot } from '../src/infrastructure/database/snapshot.mjs';
import { openPostgresDatabase } from '../src/infrastructure/database/postgres.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const state = () => ({ users: [{ id: 'user-qa', passwordHash: 'synthetic-hash' }], students: [{ id: 'student-qa' }], sessions: [{ key: 'old-session', userId: 'user-qa', expiresAt: 4102444800000 }], center: { invoices: [{ id: 'invoice-qa', amount: 250000 }], submissions: [{ id: 'submission-qa', attachment: 'synthetic-content' }] } });
function cli(script, args, env = {}) {
  return spawnSync(process.execPath, [join(root, 'scripts', script), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, DATABASE_URL: '', ...env } });
}
function ok(result) { assert.equal(result.status, 0, result.stderr); }
function files(t) {
  const directory = mkdtempSync(join(tmpdir(), 'center-recovery-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { source: join(directory, 'source.json'), backup: join(directory, 'center.backup.json'), target: join(directory, 'restored.sqlite') };
}

test('backup/restore preserves business data, revokes sessions and refuses overwrite or invalid input', t => {
  const { source, backup, target } = files(t);
  const original = state();
  writeFileSync(source, JSON.stringify(original));
  ok(cli('backup.mjs', ['backup', backup], { DATA_FILE: source }));
  assert.deepEqual(JSON.parse(readFileSync(backup)), original);
  ok(cli('backup.mjs', ['restore', backup, target]));
  assert.deepEqual(readSnapshot(target), { ...original, sessions: [] });
  const before = readFileSync(target);
  assert.notEqual(cli('backup.mjs', ['restore', backup, target]).status, 0);
  assert.deepEqual(readFileSync(target), before);
  assert.notEqual(cli('backup.mjs', ['backup', backup], { DATA_FILE: source }).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(backup)), original);
  writeFileSync(source, JSON.stringify({ users: null }));
  assert.notEqual(cli('backup.mjs', ['restore', source, target + '.invalid']).status, 0);
});

test('PostgreSQL recovery round-trip preserves source and business records in a separate database', { skip: !process.env.RECOVERY_TEST_DATABASE_URL }, async t => {
  // Explicit opt-in: this connection must allow CREATE DATABASE on a disposable QA server.
  const admin = new pg.Client({ connectionString: process.env.RECOVERY_TEST_DATABASE_URL });
  await admin.connect();
  const names = ['source', 'restored'].map(suffix => 'recovery_' + randomUUID().replaceAll('-', '') + '_' + suffix);
  const created = [];
  t.after(async () => {
    try { for (const name of created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`); }
    finally { await admin.end(); }
  });
  const urls = [];
  for (const name of names) {
    await admin.query(`CREATE DATABASE "${name}"`);
    created.push(name);
    const url = new URL(process.env.RECOVERY_TEST_DATABASE_URL);
    url.pathname = '/' + name;
    urls.push(url.href);
  }
  const original = state();
  const sourceDb = await openPostgresDatabase({ connectionString: urls[0], initialStateFactory: () => original });
  await sourceDb.close();
  const { backup, target } = files(t);
  ok(cli('backup.mjs', ['backup', backup], { DATABASE_URL: urls[0] }));
  assert.deepEqual(JSON.parse(readFileSync(backup)), original);
  ok(cli('backup.mjs', ['restore', backup, target]));
  ok(cli('import-snapshot.mjs', [target], { DATABASE_URL: urls[1] }));
  assert.notEqual(cli('import-snapshot.mjs', [target], { DATABASE_URL: urls[1] }).status, 0);
  for (const [index, url] of urls.entries()) {
    const db = await openPostgresDatabase({ connectionString: url });
    try { assert.deepEqual(await db.run(() => structuredClone(db.state)), index === 0 ? original : { ...original, sessions: [] }); }
    finally { await db.close(); }
  }
});
