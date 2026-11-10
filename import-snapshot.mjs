import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPostgresDatabase, validateSnapshot } from './postgres-database.mjs';

export function readSnapshot(file) {
  if (extname(file).toLowerCase() === '.json') {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return validateSnapshot({ ...data, sessions: data.sessions ?? [] });
  }
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    const row = source.prepare('SELECT payload FROM app_state WHERE id = 1').get();
    if (!row) throw new Error('Source SQLite database has no application data');
    return validateSnapshot(JSON.parse(row.payload));
  } finally { source.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const file = resolve(process.argv[2] || 'data/database.sqlite');
    const db = await openPostgresDatabase({
      connectionString: process.env.DATABASE_URL,
      requireEmpty: true, initialStateFactory: () => readSnapshot(file),
    });
    await db.close();
    console.log('Imported existing data into PostgreSQL. The source file was kept intact.');
  } catch (error) {
    console.error('Import failed:', error.code ?? error.message);
    process.exitCode = 1;
  }
}
