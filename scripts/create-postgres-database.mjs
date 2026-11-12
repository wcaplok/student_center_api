import { parsePostgresUrl } from '../src/infrastructure/database/postgres.mjs';
import pg from 'pg';

let client;
try {
  const url = parsePostgresUrl(process.env.DATABASE_URL);
  const databaseName = decodeURIComponent(url.pathname.slice(1));
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(databaseName) || ['postgres', 'template0', 'template1'].includes(databaseName)) {
    throw new Error('Use an application database name such as student_center');
  }
  url.pathname = '/postgres';
  client = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 5000 });
  await client.connect();
  const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
  if (existing.rowCount) console.log(`PostgreSQL database ${databaseName} already exists.`);
  else {
    // The name is restricted to a safe SQL identifier above.
    await client.query(`CREATE DATABASE "${databaseName}"`);
    console.log(`Created PostgreSQL database ${databaseName}.`);
  }
} catch (error) {
  console.error('Database creation failed:', error.code ?? error.message);
  process.exitCode = 1;
} finally { await client?.end().catch(() => {}); }
