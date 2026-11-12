import { resolve, dirname, extname } from 'node:path';
import { createApplication } from './app.mjs';
import { projectRoot } from './config/paths.mjs';
import { openPostgresDatabase } from './infrastructure/database/postgres.mjs';
import { readSnapshot } from './infrastructure/database/snapshot.mjs';
import { openDatabase } from './infrastructure/database/sqlite.mjs';

const root = projectRoot;
const production = process.env.NODE_ENV === 'production';
const adminPassword = process.env.ADMIN_PASSWORD;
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
const server = createApplication({
  database,
  ...(process.env.REQUEST_LOG === '1' ? { requestLogger: entry => console.log(JSON.stringify(entry)) } : {}),
  ...(process.env.ALLOWED_ORIGINS ? { allowedOrigins: process.env.ALLOWED_ORIGINS.split(',').map(value => value.trim()).filter(Boolean) } : {}),
});
server.listen(Number(process.env.PORT) || 3000, process.env.HOST || '127.0.0.1', () => {
  console.log(`Student Admin API: http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 3000}`);
  console.log(`Database: ${process.env.DATABASE_URL ? 'PostgreSQL' : 'SQLite'}`);
});
server.on('error', async error => { console.error(error.message); await database.close(); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(async () => {
  await server.databaseClosed;
  process.exit(0);
}));
