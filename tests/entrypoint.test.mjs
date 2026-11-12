import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, existsSync, unlinkSync, rmdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { projectRoot } from '../src/config/paths.mjs';

test('server entrypoint keeps relative DATA_FILE at the repository root when launched from another directory', async t => {
  const testRoot = join(projectRoot, '.test-data');
  mkdirSync(testRoot, { recursive: true });
  const directory = mkdtempSync(join(testRoot, 'entrypoint-'));
  const dataFile = join(directory, 'runtime.sqlite');
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, [join(projectRoot, 'src/server.mjs')], {
    cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: '', DATA_FILE: relative(projectRoot, dataFile),
      LEGACY_DATA_FILE: join(directory, 'missing.json'), NODE_ENV: 'production',
      ADMIN_PASSWORD: 'entrypoint-test-only', HOST: '127.0.0.1', PORT: String(port) },
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit'); child.kill(); await stopped;
    }
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(dataFile + suffix)) unlinkSync(dataFile + suffix);
    rmdirSync(directory);
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out: ' + stderr)), 10000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited before ready: ' + code + ' ' + stderr)); });
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('Student Admin API:')) { clearTimeout(timer); resolve(); }
    });
  });
  assert.equal(existsSync(dataFile), true);
  const health = await fetch('http://127.0.0.1:' + port + '/api/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).data.status, 'ok');
});
