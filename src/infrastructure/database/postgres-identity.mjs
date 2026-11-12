import { isDeepStrictEqual } from 'node:util';

export async function createIdentityTables(client, schema) {
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".accounts (
    id TEXT PRIMARY KEY CHECK (length(id) > 0),
    position INTEGER NOT NULL CHECK (position >= 0),
    username_key TEXT UNIQUE,
    profile JSONB NOT NULL CHECK (jsonb_typeof(profile) = 'object' AND profile ->> 'id' IS NOT NULL AND profile ->> 'id' = id)
  )`);
  await client.query(`CREATE TABLE IF NOT EXISTS "${schema}".auth_sessions (
    key TEXT PRIMARY KEY CHECK (length(key) > 0),
    user_id TEXT NOT NULL REFERENCES "${schema}".accounts(id) DEFERRABLE INITIALLY DEFERRED,
    expires_at BIGINT NOT NULL CHECK (expires_at >= 0),
    position INTEGER NOT NULL CHECK (position >= 0),
    profile JSONB NOT NULL CHECK (jsonb_typeof(profile) = 'object'
      AND profile ->> 'key' IS NOT NULL AND profile ->> 'key' = key
      AND profile ->> 'userId' IS NOT NULL AND profile ->> 'userId' = user_id
      AND profile ->> 'expiresAt' IS NOT NULL AND (profile ->> 'expiresAt')::bigint = expires_at)
  )`);
  await client.query(`CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON "${schema}".auth_sessions (user_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON "${schema}".auth_sessions (expires_at)`);
}

export async function readIdentity(client, schema) {
  const users = await client.query(`SELECT profile FROM "${schema}".accounts ORDER BY position, id`);
  const sessions = await client.query(`SELECT profile FROM "${schema}".auth_sessions ORDER BY position, key`);
  return { users: users.rows.map(row => row.profile), sessions: sessions.rows.map(row => row.profile) };
}

function changes(before, after, key) {
  const previous = new Map(before.map((profile, position) => [profile[key], { profile, position }]));
  const ids = new Set(), changed = [];
  after.forEach((profile, position) => {
    const id = profile?.[key];
    if (typeof id !== 'string' || !id || ids.has(id)) throw Error(`Invalid or duplicate identity ${key}`);
    ids.add(id);
    const old = previous.get(id);
    if (!old || old.position !== position || !isDeepStrictEqual(old.profile, profile)) changed.push({ profile, position });
  });
  return { changed, removed: before.filter(profile => !ids.has(profile[key])).map(profile => profile[key]) };
}

export async function writeIdentity(client, schema, before, after) {
  const users = changes(before.users, after.users, 'id');
  const sessions = changes(before.sessions, after.sessions, 'key');
  for (const session of after.sessions) {
    if (typeof session.userId !== 'string' || !session.userId || !Number.isSafeInteger(session.expiresAt) || session.expiresAt < 0) throw Error('Invalid authentication session');
  }
  if (sessions.removed.length) await client.query(`DELETE FROM "${schema}".auth_sessions WHERE key = ANY($1::text[])`, [sessions.removed]);
  if (users.changed.length) await client.query(`INSERT INTO "${schema}".accounts (id, position, username_key, profile)
    SELECT id, position, username_key, profile FROM jsonb_to_recordset($1::jsonb) AS incoming(id text, position integer, username_key text, profile jsonb)
    ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, username_key = EXCLUDED.username_key, profile = EXCLUDED.profile`,
  [JSON.stringify(users.changed.map(row => ({ ...row, id: row.profile.id, username_key: typeof row.profile.username === 'string' ? row.profile.username.toLowerCase() : null })))]);
  if (sessions.changed.length) await client.query(`INSERT INTO "${schema}".auth_sessions (key, user_id, expires_at, position, profile)
    SELECT key, user_id, expires_at, position, profile FROM jsonb_to_recordset($1::jsonb) AS incoming(key text, user_id text, expires_at bigint, position integer, profile jsonb)
    ON CONFLICT (key) DO UPDATE SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at, position = EXCLUDED.position, profile = EXCLUDED.profile`,
  [JSON.stringify(sessions.changed.map(row => ({ ...row, key: row.profile.key, user_id: row.profile.userId, expires_at: row.profile.expiresAt })))]);
  if (users.removed.length) await client.query(`DELETE FROM "${schema}".accounts WHERE id = ANY($1::text[])`, [users.removed]);
}

// Read-only routes need only the account owning this exact hashed session key.
export async function readIdentityForSession(client, schema, key) {
  const result = await client.query(`SELECT account.profile AS account, session.profile AS session
    FROM "${schema}".auth_sessions AS session
    JOIN "${schema}".accounts AS account ON account.id = session.user_id
    WHERE session.key = $1`, [key]);
  const row = result.rows[0];
  return { users: row ? [row.account] : [], sessions: row ? [row.session] : [] };
}
