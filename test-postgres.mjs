import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.TEST_DATABASE_URL) {
  console.error('Set TEST_DATABASE_URL in .env.test to a dedicated PostgreSQL test database.');
  process.exitCode = 1;
} else {
  const root = dirname(fileURLToPath(import.meta.url));
  const tests = readdirSync(join(root, 'tests')).filter(name => name.endsWith('.test.mjs')).map(name => join(root, 'tests', name));
  const result = spawnSync(process.execPath, ['--test', ...tests], { cwd: root, env: process.env, stdio: 'inherit' });
  if (result.error) console.error('Unable to start PostgreSQL tests:', result.error.message);
  process.exitCode = result.status ?? 1;
}
