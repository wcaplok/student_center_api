import { resolve } from 'node:path';
import { openPostgresDatabase } from '../src/infrastructure/database/postgres.mjs';
import { readSnapshot } from '../src/infrastructure/database/snapshot.mjs';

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
