import { resolve, dirname, extname } from 'node:path';
import { verifyPassword } from './modules/auth/password.mjs';
import { createApplication } from './app.mjs';
import { projectRoot } from './config/paths.mjs';
import { openPostgresDatabase } from './infrastructure/database/postgres.mjs';
import { readSnapshot } from './infrastructure/database/snapshot.mjs';
import { openDatabase } from './infrastructure/database/sqlite.mjs';

const root = projectRoot;
const production = process.env.NODE_ENV === 'production';
const adminPassword = process.env.ADMIN_PASSWORD;
const host = process.env.HOST || '127.0.0.1';
const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',').map(value => value.trim()).filter(Boolean);
if (!production && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
  throw new Error('Set NODE_ENV=production before binding the API to a non-loopback address');
}
if (production && (!allowedOrigins?.length || allowedOrigins.some(value => {
  const origin = new URL(value);
  return origin.protocol !== 'https:' || origin.origin !== value;
}))) {
  throw new Error('Set ALLOWED_ORIGINS to the exact HTTPS origin(s) of the web app');
}
let database;
if (process.env.DATABASE_URL) {
  database = await openPostgresDatabase({
    connectionString: process.env.DATABASE_URL, production, adminPassword,
    ...(process.env.SQLITE_IMPORT_FILE ? { initialStateFactory: () => readSnapshot(resolve(root, process.env.SQLITE_IMPORT_FILE)) } : {}),
  });
} else {
  const configuredFile = process.env.DATA_FILE || 'data/database.sqlite';
  const legacySetting = extname(configuredFile).toLowerCase() === '.json';
  const dataFile = resolve(root, legacySetting ? configuredFile.slice(0, -5) + '.sqlite' : configuredFile);
  database = openDatabase(dataFile, {
    production, adminPassword,
    legacyFile: process.env.LEGACY_DATA_FILE ? resolve(root, process.env.LEGACY_DATA_FILE) :
      legacySetting ? resolve(root, configuredFile) : resolve(dirname(dataFile), 'database.json'),
  });
}
// An existing database or imported snapshot can still contain development accounts.
if (production) {
  const demoNames = new Set(['admin', 'teacher', 'student']);
  const hasDefaultCredentials = await database.run(() => database.state.users.some(user =>
    user.status === 'active' && demoNames.has(user.username.toLowerCase()) &&
    verifyPassword('123456', user.passwordHash)));
  if (hasDefaultCredentials) {
    await database.close();
    throw new Error('Rotate passwords or disable active accounts with development credentials before starting production');
  }
}

const server = createApplication({
  database, production, trustLoopbackProxy: process.env.TRUST_LOOPBACK_PROXY === '1',
  ...(process.env.REQUEST_LOG === '1' ? { requestLogger: entry => console.log(JSON.stringify(entry)) } : {}),
  ...(allowedOrigins ? { allowedOrigins } : {}),
});
server.listen(Number(process.env.PORT) || 3000, host, () => {
  console.log(`Student Admin API: http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 3000}`);
  console.log(`Database: ${process.env.DATABASE_URL ? 'PostgreSQL' : 'SQLite'}`);
});
server.on('error', async error => { console.error(error.message); await database.close(); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(async () => {
  await server.databaseClosed;
  process.exit(0);
}));
