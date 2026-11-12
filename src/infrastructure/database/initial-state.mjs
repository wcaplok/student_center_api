import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { hashPassword } from '../../modules/auth/password.mjs';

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
