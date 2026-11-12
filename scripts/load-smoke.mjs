import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createApplication } from '../src/app.mjs';

// No .env loading, database URL or HTTP target: only a temporary local SQLite API.
const total = Number(process.env.LOAD_REQUESTS || 500);
const concurrency = Number(process.env.LOAD_CONCURRENCY || 20);
if (!Number.isInteger(total) || total < 1 || total > 10000 || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 100) throw Error('Use 1..10000 requests and 1..100 workers');
const directory = mkdtempSync(join(tmpdir(), 'center-load-'));
let server;
try {
  server = createApplication({ dataFile: join(directory, 'database.sqlite') });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: '123456' }), signal: AbortSignal.timeout(10000) });
  const login = await response.json();
  if (!response.ok || !login.data?.token) throw Error('Synthetic login failed');
  const headers = { authorization: `Bearer ${login.data.token}` };
  for (let i = 0; i < 10; i++) await (await fetch(base + '/api/auth/me', { headers })).arrayBuffer();
  const durations = [];
  let next = 0, failures = 0;
  const started = performance.now();
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (next < total) {
      const index = next++;
      const start = performance.now();
      try {
        const result = await fetch(base + (index % 2 ? '/api/students' : '/api/auth/me'), { headers, signal: AbortSignal.timeout(10000) });
        const body = await result.json();
        if (result.status !== 200 || body.code !== 200 || !body.data) failures++;
      } catch { failures++; }
      durations.push(performance.now() - start);
    }
  }));
  const seconds = (performance.now() - started) / 1000;
  durations.sort((a, b) => a - b);
  const percentile = p => Math.round(durations[Math.ceil(p * durations.length) - 1] * 100) / 100;
  console.log(JSON.stringify({ workload: 'synthetic authenticated me/students reads, 8 students', database: 'SQLite', requests: total, concurrency, failures, elapsedSeconds: +seconds.toFixed(3), requestsPerSecond: +(total / seconds).toFixed(2), p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99) }));
  if (failures) process.exitCode = 1;
} finally {
  try { if (server?.listening) { server.close(); await server.databaseClosed; } }
  finally { rmSync(directory, { recursive: true, force: true }); }
}
