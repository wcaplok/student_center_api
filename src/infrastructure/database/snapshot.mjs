import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateSnapshot } from './postgres.mjs';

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
