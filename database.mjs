import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, openSync, closeSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function verifyPassword(password, hash) {
  const [salt, key] = hash.split(':');
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(key, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function initialState(legacyFile, { production, adminPassword }) {
  if (legacyFile && existsSync(legacyFile)) {
    const state = JSON.parse(readFileSync(legacyFile, 'utf8'));
    if (!Array.isArray(state.students) || !Array.isArray(state.users)) throw new Error('Invalid database format');
    return { ...state, sessions: [] };
  }
  if (production && (!adminPassword || adminPassword.length < 8)) {
    throw new Error('Set ADMIN_PASSWORD (at least 8 characters) before initializing a production database');
  }
  const createdAt = new Date().toISOString();
  const names = [
    ['Nguyen Minh Anh', 'Computer Science', 'CS-2024-A'],
    ['Tran Quoc Bao', 'Business Administration', 'BA-2023-A'],
    ['Le Thu Ha', 'Computer Science', 'CS-2024-A'],
    ['Pham Duc Huy', 'Electrical Engineering', 'EE-2022-A'],
    ['Hoang Ngoc Linh', 'Business Administration', 'BA-2023-A'],
    ['Vu Tuan Kiet', 'Computer Science', 'CS-2024-B'],
    ['Do Mai Phuong', 'Electrical Engineering', 'EE-2022-A'],
    ['Bui Gia Huy', 'Computer Science', 'CS-2024-B'],
  ];
  const students = production ? [] : names.map(([fullName, major, className], i) => ({
    id: `student-${i + 1}`, studentCode: `SV${2024001 + i}`, fullName,
    email: `student${i + 1}@university.edu`, phone: `090123450${i}`,
    dateOfBirth: `200${i % 3 + 2}-0${i % 8 + 1}-15`, gender: i % 2 ? 'male' : 'female',
    major, className, enrollmentYear: 2024 - i % 3,
    status: i === 3 ? 'graduated' : i === 6 ? 'suspended' : 'active',
    address: 'Ho Chi Minh City, Vietnam', notes: '', createdAt, updatedAt: createdAt,
  }));
  const makeUser = (username, role, studentId = null) => ({
    id: randomUUID(), username, email: `${username}@university.edu`, role, studentId,
    passwordHash: hashPassword(username === 'admin' ? (adminPassword || '123456') : '123456'),
    status: 'active', createdAt, lastLogin: '',
  });
  return { students, users: [makeUser('admin', 'admin'), ...(!production ? [makeUser('teacher', 'teacher'), makeUser('student', 'student', students[0].id)] : [])], sessions: [] };
}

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
