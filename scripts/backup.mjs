import { readPostgresSnapshot } from '../src/infrastructure/database/postgres-students.mjs';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import { readSnapshot } from '../src/infrastructure/database/snapshot.mjs';

const [action, file, target] = process.argv.slice(2);
try {
 if (!file || !['backup','restore'].includes(action)) throw Error('Usage: backup FILE | restore FILE NEW_SQLITE_TARGET');
 if (action === 'backup') {
  let state;
  if (process.env.DATABASE_URL) {
   const client = new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000});
   try { await client.connect(); await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); state=await readPostgresSnapshot(client); await client.query('COMMIT'); } finally { await client.end(); }
  } else state=readSnapshot(resolve(process.env.DATA_FILE || 'data/database.sqlite'));
  writeFileSync(resolve(file),JSON.stringify(state),{flag:'wx',mode:0o600});
  console.log('Backup written. Contains private data; keep outside Git.');
 } else {
  if(!target)throw Error('A new SQLite target path is required; existing files are never overwritten');
  const state=readSnapshot(resolve(file));
  // Revocation avoids restoring old authenticated sessions.
  state.sessions=[];
  writeFileSync(resolve(target),'',{flag:'wx',mode:0o600});
  const db=new DatabaseSync(resolve(target));
  try { db.exec('CREATE TABLE app_state (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL)');
   db.prepare('INSERT INTO app_state VALUES (1,0,?)').run(JSON.stringify(state));
  } finally { db.close(); }
  console.log('Restored into a new SQLite file; sessions revoked. Validate before selecting DATA_FILE.');
 }
} catch(error) { console.error('Backup/restore failed:',error.code ?? error.message); process.exitCode=1; }
