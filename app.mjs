import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { openDatabase, hashPassword, verifyPassword } from './database.mjs';
import { can, publicUser, ROLES, studentAccess } from './policy.mjs';
import { validateAvatar } from './avatar.mjs';
import { centerRecords, handleCenter } from './center.mjs';
import { handleAttendance } from './attendance.mjs';
import { handleWorkflow } from './learning-workflow.mjs';
import { handleHomework } from './homework.mjs';
import { handleQuizzes, expireQuizAttempts } from './quizzes.mjs';
import { handleFinance } from './finance.mjs';
import { handleEnrollmentRequests } from './enrollment-requests.mjs';

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new ApiError(status, message); };
const text = (value, name, max = 200, optional = false) => {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, `${name} is required and must be at most ${max} characters`);
  return value.trim();
};
const email = value => {
  const result = text(value, 'Email', 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) fail(400, 'Enter a valid email address');
  return result;
};

async function readBody(req, limit = 64 * 1024) {
  if (Object.hasOwn(req, 'parsedBody')) return req.parsedBody;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'Request body is too large');
    chunks.push(chunk);
  }
  try {
    const body = Buffer.concat(chunks).toString('utf8');
    const data = JSON.parse(body || '{}');
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'Expected a JSON object');
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    fail(400, 'Invalid JSON');
  }
}

function studentInput(data) {
  const studentCode = text(data.studentCode, 'Student ID', 30).toUpperCase();
  if (!/^[A-Z0-9_-]+$/.test(studentCode)) fail(400, 'Student ID can contain only letters, digits, underscores, and hyphens');
  const status = data.status;
  if (!['active', 'graduated', 'suspended'].includes(status)) fail(400, 'Invalid student status');
  const gender = data.gender || 'other';
  if (!['male', 'female', 'other'].includes(gender)) fail(400, 'Invalid gender');
  const enrollmentYear = Number(data.enrollmentYear);
  if (!Number.isInteger(enrollmentYear) || enrollmentYear < 1950 || enrollmentYear > new Date().getFullYear() + 1) fail(400, 'Invalid enrollment year');
  const dateOfBirth = text(data.dateOfBirth, 'Date of birth', 10);
  const parsed = new Date(`${dateOfBirth}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateOfBirth || parsed > new Date()) fail(400, 'Enter a valid date of birth');
  const phone = text(data.phone, 'Phone', 30, true);
  if (phone && !/^\+?[\d\s().-]{7,30}$/.test(phone)) fail(400, 'Enter a valid phone number');
  return {
    studentCode, fullName: text(data.fullName, 'Full name', 120), email: email(data.email), phone,
    dateOfBirth, gender, major: text(data.major, 'Major', 100), className: text(data.className, 'Class', 60),
    enrollmentYear, status, address: text(data.address, 'Address', 300, true), notes: text(data.notes, 'Notes', 2000, true),
  };
}

export function createApplication({ database, dataFile, legacyFile, production = false, adminPassword, allowedOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173'] } = {}) {
  const db = database ?? openDatabase(dataFile, { production, adminPassword, legacyFile });
  const loginAttempts = new Map();
  const fakeHash = hashPassword(randomBytes(32).toString('hex'));
  const digest = token => createHash('sha256').update(token).digest('hex');
  const sessionKey = req => {
    const match = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/);
    return match ? digest(match[1]) : null;
  };
  const revoke = id => { db.state.sessions = db.state.sessions.filter(session => session.userId !== id); };
  const authorize = req => {
    const key = sessionKey(req);
    const session = key && db.state.sessions.find(session => session.key === key);
    if (!session || session.expiresAt <= Date.now()) fail(401, 'Your session has expired. Please sign in again');
    const user = db.state.users.find(item => item.id === session.userId);
    if (!user || user.status !== 'active') fail(401, 'Account access has been revoked');
    return user;
  };
  const requireAdmin = user => { if (user.role !== 'admin') fail(403, 'Only administrators can manage accounts and roles'); };
  const requireAction = (user, action, id) => { if (!can(user, action, id, db.state)) fail(403, 'You do not have permission to perform this action'); };
  const publicRole = ([code, role]) => ({ id: code, code, ...role, status: 'active', dynamicRoutesList: publicUser({ role: code }).dynamicRoutesList });

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (data, message = 'OK') => ({ data, message });
    try {
      // Read large uploads before taking the PostgreSQL transaction lock.
      if (['POST', 'PUT'].includes(req.method)) {
        const requestPath = new URL(req.url, 'http://localhost').pathname;
        const limit = /^\/api\/v1\/(assignments|submissions|submission-files)(?:\/|$)/.test(requestPath) ? 12 * 1024 * 1024
          : /^\/api\/v1\/(quizzes|attempts)(?:\/|$)/.test(requestPath) ? 512 * 1024
            : requestPath === '/api/auth/avatar' || /^\/api\/users(?:\/|$)/.test(requestPath) ? 190000 : 64 * 1024;
        req.parsedBody = await readBody(req, limit);
      }
      const result = await db.run(async () => {
        const origin = req.headers.origin;
        if (origin) {
          if (!allowedOrigins.includes(origin)) fail(403, 'Origin is not allowed');
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        }
        if (req.method === 'OPTIONS') return { status: 204 };
        const url = new URL(req.url, 'http://localhost');
        const path = url.pathname;
        const method = req.method;
        if (path === '/api/health' && method === 'GET') return send({ status: 'ok' });
        if (path === '/api/auth/login' && method === 'POST') {
          const input = await readBody(req);
          const username = text(input.username, 'Username', 40).toLowerCase();
          const password = text(input.password, 'Password', 128);
          const key = req.socket.remoteAddress;
          const now = Date.now();
          // Keep failed-login state bounded and apply the limit across usernames.
          for (const [ip, attempt] of loginAttempts) if (attempt.until <= now) loginAttempts.delete(ip);
          const attempt = loginAttempts.get(key) || { count: 0, until: now + 15 * 60 * 1000 };
          if (attempt.count >= 20) fail(429, 'Too many sign-in attempts. Try again in 15 minutes');
          const user = db.state.users.find(item => item.username.toLowerCase() === username);
          const valid = verifyPassword(password, user?.passwordHash || fakeHash);
          if (!user || !valid || user.status !== 'active') {
            attempt.count++; loginAttempts.set(key, attempt);
            fail(401, 'Incorrect username or password');
          }
          loginAttempts.delete(key);
          const token = randomBytes(32).toString('hex');
          const expiresIn = input.remember ? 7 * 24 * 60 * 60 * 1000 : 2 * 60 * 60 * 1000;
          db.state.sessions = db.state.sessions.filter(session => session.expiresAt > now);
          db.state.sessions.push({ key: digest(token), userId: user.id, expiresAt: now + expiresIn });
          user.lastLogin = new Date().toISOString(); db.save();
          return send({ token, refreshToken: randomBytes(32).toString('hex'), expiresIn, user: publicUser(user) });
        }

        const user = authorize(req);
        if (/^\/api\/v1\/enrollment-requests(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return send(handleEnrollmentRequests({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/(charges|payments)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return send(handleFinance({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/(assignments|submissions|submission-files)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req, 12 * 1024 * 1024) : {};
          return send(handleHomework({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/(quizzes|attempts)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req, 512 * 1024) : {};
          return send(handleQuizzes({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/(leave-requests|makeup-options|makeup-absences|makeup-bookings|notifications)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return send(handleWorkflow({ db, user: authorize(req), path, method, input, query: url.searchParams, fail }));
        }
        if (path === '/api/center-options' && method === 'GET') {
          if (!['admin', 'manager'].includes(user.role)) fail(403, 'Access denied');
          return send({
            teachers: db.state.users.filter(account => account.role === 'teacher' && account.status === 'active')
              .map(account => ({ id: account.id, name: account.username, active: true })),
            students: db.state.students.filter(student => student.status === 'active' && studentAccess(user, student.id, db.state))
              .map(student => ({ id: student.id, name: `${student.fullName} (${student.studentCode})`, active: true })),
          });
        }
        const attendanceMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/attendance(\/finalize)?$/);
        if (attendanceMatch) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return send(handleAttendance({ db, sessionId: attendanceMatch[1], finalize: !!attendanceMatch[2], method, user: authorize(req), input, fail }));
        }
        const centerMatch = path.match(/^\/api\/v1\/([a-z]+)(?:\/([^/]+))?$/);
        if (centerMatch) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return send(handleCenter({ db, resource: centerMatch[1], id: centerMatch[2], method, user: authorize(req), input, fail }));
        }
        if (path === '/api/auth/me' && method === 'GET') return send(publicUser(user));
        if (path === '/api/auth/avatar' && method === 'PUT') {
          const input = await readBody(req, 190000);
          const current = authorize(req);
          let avatar;
          try { avatar = validateAvatar(input.avatar); } catch (error) { fail(400, error.message); }
          // Identity always comes from the session, never an ID or role in input.
          current.avatar = avatar; db.save(); return send(publicUser(current));
        }
        if (path === '/api/auth/logout' && method === 'POST') {
          const key = sessionKey(req);
          db.state.sessions = db.state.sessions.filter(session => session.key !== key);
          db.save();
          return send(null);
        }
        if (path === '/api/auth/change-password' && method === 'POST') {
          const input = await readBody(req);
          const current = authorize(req);
          if (typeof input.oldPassword !== 'string' || !verifyPassword(input.oldPassword, current.passwordHash)) fail(400, 'Current password is incorrect');
          const password = text(input.newPassword, 'New password', 128);
          if (password.length < 8) fail(400, 'New password must contain at least 8 characters');
          current.passwordHash = hashPassword(password); revoke(current.id); db.save();
          return send(null, 'Password changed. Sign in again');
        }
        if (path === '/api/roles/routes' && method === 'GET') return send(publicUser(user).dynamicRoutesList);
        if (path === '/api/roles' && method === 'GET') { requireAdmin(user); return send(Object.entries(ROLES).map(publicRole)); }
        if (path === '/api/student-options' && method === 'GET') {
          requireAdmin(user);
          return send(db.state.students.map(({ id, studentCode, fullName }) => ({ id, studentCode, fullName })));
        }

        if (path === '/api/overview' && method === 'GET') {
          if (!['admin', 'teacher'].includes(user.role)) fail(403, 'Access denied');
          requireAction(user, 'read');
          const students = db.state.students;
          const counts = field => Object.entries(students.reduce((result, item) => {
            result[item[field]] = (result[item[field]] || 0) + 1; return result;
          }, {})).map(([name, count]) => ({ name, count }));
          return send({ total: students.length, active: students.filter(s => s.status === 'active').length,
            graduated: students.filter(s => s.status === 'graduated').length, suspended: students.filter(s => s.status === 'suspended').length,
            majors: counts('major'), classes: counts('className'),
            recent: [...students].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5) });
        }

        if (path === '/api/students/me' && method === 'GET') {
          if (user.role !== 'student') fail(403, 'This endpoint is for student accounts');
          const student = db.state.students.find(item => item.id === user.studentId);
          if (!student) fail(404, 'No student profile is linked to your account. Contact an administrator');
          return send(student);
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
          return send({ list: filtered.slice((current - 1) * pageSize, current * pageSize), total: filtered.length, current, pageSize,
            majors: [...new Set(visible.map(s => s.major))].sort() });
        }
        if (path === '/api/students' && method === 'POST') {
          requireAction(user, 'create');
          const data = studentInput(await readBody(req));
          requireAction(authorize(req), 'create');
          if (db.state.students.some(s => s.studentCode === data.studentCode || s.email.toLowerCase() === data.email.toLowerCase())) fail(409, 'Student ID or email already exists');
          const now = new Date().toISOString();
          const student = { id: randomUUID(), ...data, createdAt: now, updatedAt: now };
          db.state.students.unshift(student); db.save(); return send(student, 'Student created');
        }
        const studentMatch = path.match(/^\/api\/students\/([^/]+)$/);
        if (studentMatch) {
          const id = studentMatch[1];
          const action = { GET: 'read', PUT: 'edit', DELETE: 'delete' }[method];
          if (!action) fail(405, 'Method not allowed');
          requireAction(user, action, id);
          const student = db.state.students.find(s => s.id === id);
          if (!student) fail(404, 'Student not found');
          if (method === 'GET') return send(student);
          if (method === 'PUT') {
            const data = studentInput(await readBody(req));
            requireAction(authorize(req), 'edit', id);
            if (!db.state.students.includes(student)) fail(404, 'Student not found');
            if (db.state.students.some(s => s.id !== id && (s.studentCode === data.studentCode || s.email.toLowerCase() === data.email.toLowerCase()))) fail(409, 'Student ID or email already exists');
            Object.assign(student, data, { updatedAt: new Date().toISOString() }); db.save(); return send(student);
          }
          if (db.state.users.some(u => u.studentId === id)) fail(409, 'This student has a linked account. Delete or reassign that account before deleting the profile');
          if (db.state.users.some(u => (u.studentIds ?? []).includes(id))) fail(409, 'This student has a linked parent');
          if (centerRecords(db.state, 'enrollments').some(item => item.studentId === id)) fail(409, 'This student has enrollment history');
          db.state.students = db.state.students.filter(s => s.id !== id); db.save(); return send(null, 'Student deleted');
        }

        if (path === '/api/users' || path.startsWith('/api/users/')) {
          requireAdmin(user);
          if (path === '/api/users' && method === 'GET') return send(db.state.users.map(publicUser));
          const match = path.match(/^\/api\/users\/([^/]+)$/);
          const target = match ? db.state.users.find(u => u.id === match[1]) : null;
          if (match && !target) fail(404, 'Account not found');
          if (match && method === 'DELETE') {
            if (target.id === user.id) fail(400, 'You cannot delete your own account');
            if (centerRecords(db.state, 'classes').some(item => item.teacherId === target.id)) fail(409, 'This teacher has class history');
            db.state.accessAudit ??= [];
            db.state.accessAudit.push({ userId: target.id, changedBy: user.id, at: new Date().toISOString(),
              before: { role: target.role, status: target.status, branchIds: target.branchIds ?? [], classIds: target.classIds ?? [], studentIds: target.studentIds ?? [] }, after: null });
            db.state.users = db.state.users.filter(u => u.id !== target.id); revoke(target.id); db.save(); return send(null);
          }
          if ((path === '/api/users' && method === 'POST') || (match && method === 'PUT')) {
            const input = await readBody(req, 190000);
            requireAdmin(authorize(req));
            if (target && !db.state.users.includes(target)) fail(404, 'Account not found');
            const username = text(input.username, 'Username', 40).toLowerCase();
            if (!/^[a-z0-9_]{3,40}$/.test(username)) fail(400, 'Username must contain 3–40 letters, digits, or underscores');
            const role = input.role;
            if (typeof role !== 'string' || !Object.hasOwn(ROLES, role)) fail(400, 'Invalid role');
            if (!['active', 'inactive'].includes(input.status)) fail(400, 'Invalid account status');
            if (target?.role === 'teacher' && (role !== 'teacher' || input.status !== 'active') &&
                centerRecords(db.state, 'classes').some(item => item.active && item.teacherId === target.id)) fail(409, 'This teacher is assigned to an active class');
            if (target?.id === user.id && (role !== 'admin' || input.status !== 'active')) fail(400, 'You cannot remove your own administrator access');
            const studentId = role === 'student' ? input.studentId : null;
            if (role === 'student' && !db.state.students.some(s => s.id === studentId)) fail(400, 'Select an existing student profile');
            if (studentId && db.state.users.some(u => u.id !== target?.id && u.studentId === studentId)) fail(409, 'That student profile already has an account');
            const accountEmail = email(input.email);
            if (db.state.users.some(u => u.id !== target?.id && (u.username === username || u.email.toLowerCase() === accountEmail.toLowerCase()))) fail(409, 'Username or email already exists');
            const password = input.password === undefined || input.password === '' ? '' : text(input.password, 'Password', 128);
            if ((!target || password) && password.length < 8) fail(400, 'Password must contain at least 8 characters');
            const changes = { username, email: accountEmail, role, status: input.status, studentId };
            const canGrade = role === 'assistant' ? input.canGrade ?? (target?.role === role ? target.canGrade : false) ?? false : false;
            if (typeof canGrade !== 'boolean') fail(400, 'Invalid grading permission');
            changes.canGrade = canGrade;
            for (const [key, allowedRole, rows] of [
              ['branchIds', 'manager', centerRecords(db.state, 'branches')],
              ['classIds', 'assistant', centerRecords(db.state, 'classes')],
              ['studentIds', 'parent', db.state.students],
            ]) {
              const values = role === allowedRole ? input[key] ?? (target?.role === role ? target[key] : []) ?? [] : [];
              if (!Array.isArray(values) || values.length > 100 || new Set(values).size !== values.length ||
                  values.some(id => typeof id !== 'string' || !rows.some(row => row.id === id))) fail(400, `Invalid ${key}`);
              if (key !== 'studentIds' && values.some(id => !rows.find(row => row.id === id).active &&
                  !(target?.role === role && (target[key] ?? []).includes(id)))) fail(400, 'Select active assignments');
              changes[key] = [...values].sort();
            }
            if (Object.hasOwn(input, 'avatar')) {
              try { changes.avatar = validateAvatar(input.avatar); } catch (error) { fail(400, error.message); }
            }
            if (password) changes.passwordHash = hashPassword(password);
            if (target) {
              const accessChanged = password || target.role !== role || target.status !== input.status || target.studentId !== studentId ||
                (target.canGrade ?? false) !== canGrade ||
                ['branchIds', 'classIds', 'studentIds'].some(key => JSON.stringify(target[key] ?? []) !== JSON.stringify(changes[key]));
              if (accessChanged) {
                db.state.accessAudit ??= [];
                db.state.accessAudit.push({ userId: target.id, changedBy: user.id, at: new Date().toISOString(),
                  before: { role: target.role, status: target.status, canGrade: target.canGrade ?? false, branchIds: target.branchIds ?? [], classIds: target.classIds ?? [], studentIds: target.studentIds ?? [] },
                  after: { role, status: input.status, canGrade, branchIds: changes.branchIds, classIds: changes.classIds, studentIds: changes.studentIds } });
              }
              Object.assign(target, changes);
              if (accessChanged) revoke(target.id);
              db.save();
              return send(publicUser(target));
            }
            const account = { id: randomUUID(), ...changes, createdAt: new Date().toISOString(), lastLogin: '' };
            db.state.users.push(account);
            db.state.accessAudit ??= [];
            db.state.accessAudit.push({ userId: account.id, changedBy: user.id, at: new Date().toISOString(), before: null,
              after: { role, status: input.status, canGrade, branchIds: changes.branchIds, classIds: changes.classIds, studentIds: changes.studentIds } });
            db.save(); return send(publicUser(account));
          }
          fail(405, 'Method not allowed');
        }
        fail(404, 'API endpoint not found');
      });
      if (result.status === 204) { res.writeHead(204); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ code: 200, ...result }));
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 500;
      if (status === 500) console.error('API request failed:', error.code ?? error.message);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ code: status, data: null, message: status === 500 ? 'Internal server error' : error.message }));
    }
  });
  server.requestTimeout = 120000;
  const expiryTimer = setInterval(async () => {
    try { await db.run(() => expireQuizAttempts(db)); } catch (error) { console.error('Quiz expiry failed:', error.code ?? error.message); }
  }, 10000);
  expiryTimer.unref();
  server.databaseClosed = new Promise((resolve, reject) => server.once('close', () => {
    clearInterval(expiryTimer);
    Promise.resolve().then(() => db.close()).then(resolve, reject);
  }));
  return server;
}
