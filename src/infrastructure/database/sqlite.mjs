import { mkdirSync, openSync, closeSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initialState } from './initial-state.mjs';

export function openDatabase(file, { production = false, adminPassword, legacyFile } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  closeSync(openSync(file, 'a', 0o600));
  const sqlite = new DatabaseSync(file);
  try {
    sqlite.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS app_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        payload TEXT NOT NULL CHECK (json_valid(payload))
      ) STRICT;
    `);
    const read = sqlite.prepare('SELECT revision, payload FROM app_state WHERE id = 1');
    const update = sqlite.prepare('UPDATE app_state SET revision = revision + 1, payload = ? WHERE id = 1 AND revision = ?');
    let current = read.get();
    if (!current) {
      sqlite.prepare('INSERT OR IGNORE INTO app_state VALUES (1, 0, ?)').run(JSON.stringify(initialState(legacyFile, { production, adminPassword })));
      current = read.get();
    }
    let state = JSON.parse(current.payload);
    return {
      check() { if (!read.get()) throw new Error('Application data is unavailable'); },
      get state() { return state; },
      run: work => work(),
      save() {
        try {
          if (update.run(JSON.stringify(state), current.revision).changes !== 1) throw new Error('Concurrent database write');
          current = { revision: current.revision + 1 };
        } catch (error) {
          current = read.get();
          state = JSON.parse(current.payload);
          throw error;
        }
      },
      close: () => sqlite.close(),
    };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}
