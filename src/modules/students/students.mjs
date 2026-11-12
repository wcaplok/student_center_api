import { randomUUID } from 'node:crypto';
import { fail, readBody, apiResult } from '../../shared/http.mjs';
import { studentAccess } from '../access/policy.mjs';
import { centerRecords } from '../center/center.mjs';
import { studentInput } from './validation.mjs';

export async function handleStudents({ db, user, req, path, method, url, auth }) {
  const { authorize, requireAction, requireAdmin } = auth;
    if (path === '/api/student-options' && method === 'GET') {
      requireAdmin(user);
      return apiResult(db.state.students.map(({ id, studentCode, fullName }) => ({ id, studentCode, fullName })));
    }

    if (path === '/api/overview' && method === 'GET') {
      if (!['admin', 'teacher'].includes(user.role)) fail(403, 'Access denied');
      requireAction(user, 'read');
      const students = db.state.students;
      const counts = field => Object.entries(students.reduce((result, item) => {
        result[item[field]] = (result[item[field]] || 0) + 1; return result;
      }, {})).map(([name, count]) => ({ name, count }));
      return apiResult({ total: students.length, active: students.filter(s => s.status === 'active').length,
        graduated: students.filter(s => s.status === 'graduated').length, suspended: students.filter(s => s.status === 'suspended').length,
        majors: counts('major'), classes: counts('className'),
        recent: [...students].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5) });
    }

    if (path === '/api/students/me' && method === 'GET') {
      if (user.role !== 'student') fail(403, 'This endpoint is for student accounts');
      const student = db.state.students.find(item => item.id === user.studentId);
      if (!student) fail(404, 'No student profile is linked to your account. Contact an administrator');
      return apiResult(student);
    }
    if (path === '/api/students' && method === 'GET') {
      requireAction(user, 'read');
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const status = url.searchParams.get('status');
      const major = url.searchParams.get('major');
      const visible = db.state.students.filter(s => studentAccess(user, s.id, db.state));
      const filtered = visible.filter(s => (!status || s.status === status) && (!major || s.major === major) &&
        (!search || [s.studentCode, s.fullName, s.email, s.className].some(value => value.toLowerCase().includes(search))));
      const current = Math.max(1, Math.floor(Number(url.searchParams.get('current')) || 1));
      const pageSize = Math.min(100, Math.max(1, Math.floor(Number(url.searchParams.get('pageSize')) || 10)));
      return apiResult({ list: filtered.slice((current - 1) * pageSize, current * pageSize), total: filtered.length, current, pageSize,
        majors: [...new Set(visible.map(s => s.major))].sort() });
    }
    if (path === '/api/students' && method === 'POST') {
      requireAction(user, 'create');
      const data = studentInput(await readBody(req));
      requireAction(authorize(req), 'create');
      if (db.state.students.some(s => s.studentCode === data.studentCode || s.email.toLowerCase() === data.email.toLowerCase())) fail(409, 'Student ID or email already exists');
      const now = new Date().toISOString();
      const student = { id: randomUUID(), ...data, createdAt: now, updatedAt: now };
      db.state.students.unshift(student); db.save(); return apiResult(student, 'Student created');
    }
    const studentMatch = path.match(/^\/api\/students\/([^/]+)$/);
    if (studentMatch) {
      const id = studentMatch[1];
      const action = { GET: 'read', PUT: 'edit', DELETE: 'delete' }[method];
      if (!action) fail(405, 'Method not allowed');
      requireAction(user, action, id);
      const student = db.state.students.find(s => s.id === id);
      if (!student) fail(404, 'Student not found');
      if (method === 'GET') return apiResult(student);
      if (method === 'PUT') {
        const data = studentInput(await readBody(req));
        requireAction(authorize(req), 'edit', id);
        if (!db.state.students.includes(student)) fail(404, 'Student not found');
        if (db.state.students.some(s => s.id !== id && (s.studentCode === data.studentCode || s.email.toLowerCase() === data.email.toLowerCase()))) fail(409, 'Student ID or email already exists');
        Object.assign(student, data, { updatedAt: new Date().toISOString() }); db.save(); return apiResult(student);
      }
      if (db.state.users.some(u => u.studentId === id)) fail(409, 'This student has a linked account. Delete or reassign that account before deleting the profile');
      if (db.state.users.some(u => (u.studentIds ?? []).includes(id))) fail(409, 'This student has a linked parent');
      if (centerRecords(db.state, 'enrollments').some(item => item.studentId === id)) fail(409, 'This student has enrollment history');
      db.state.students = db.state.students.filter(s => s.id !== id); db.save(); return apiResult(null, 'Student deleted');
    }

  fail(404, 'API endpoint not found');
}
