import { existsSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { projectRoot } from '../src/config/paths.mjs';

const action = process.argv[2] || 'ensure';
try {
  if (!['ensure', 'start', 'stop', 'status'].includes(action)) throw Error('Use ensure, start, stop or status');
  const file = join(projectRoot, 'data', 'local-postgres.json');
  if (!existsSync(file)) {
    if (action !== 'ensure') throw Error('Local PostgreSQL is not configured on this machine');
  } else {
    const config = JSON.parse(readFileSync(file, 'utf8'));
    const envFile = join(projectRoot, '.env');
    if (existsSync(envFile)) process.loadEnvFile(envFile);
    let url;
    try { url = new URL(process.env.DATABASE_URL); } catch { /* A non-local setup needs no auto-start. */ }
    const selected = url && ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === '127.0.0.1' && url.port === String(config.port) && url.pathname === '/student_center';
    if (!selected) {
      if (action !== 'ensure') throw Error('The API is not configured to use this local PostgreSQL cluster');
    } else {
      const root = resolve(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'StudentCenter', 'PostgreSQL18');
      const data = join(root, 'data');
      const pgCtl = resolve(process.env.ProgramFiles || 'C:/Program Files', 'PostgreSQL', '18', 'bin', 'pg_ctl.exe');
      if (process.platform !== 'win32' || resolve(config.dataDirectory).toLowerCase() !== data.toLowerCase() || config.port !== 55432 || !existsSync(join(data, 'PG_VERSION')) || !existsSync(pgCtl)) throw Error('Unexpected local PostgreSQL configuration');
      const run = args => spawnSync(pgCtl, args, { encoding: 'utf8', timeout: 60000, windowsHide: true });
      const status = run(['-D', data, 'status']);
      if (![0, 3].includes(status.status)) throw Error('Cannot determine local PostgreSQL status');
      if (action === 'status') console.log(status.status === 0 ? 'Local PostgreSQL is running on 127.0.0.1:55432.' : 'Local PostgreSQL is stopped.');
      else if (action === 'stop') {
        if (status.status === 0 && run(['-D', data, '-m', 'fast', '-w', 'stop']).status !== 0) throw Error('Local PostgreSQL stop failed');
        console.log('Local PostgreSQL is stopped.');
      } else if (status.status !== 0) {
        if (run(['-D', data, '-l', join(root, 'server.log'), '-w', 'start']).status !== 0) throw Error('Local PostgreSQL start failed; inspect the private server log');
        console.log('Local PostgreSQL started on 127.0.0.1:55432.');
      }
    }
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
