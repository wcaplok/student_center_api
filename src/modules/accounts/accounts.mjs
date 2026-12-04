import { randomUUID } from 'node:crypto';
import { fail, readBody, apiResult } from '../../shared/http.mjs';
import { text, email } from '../../shared/input.mjs';
import { configurableStudentPermissions, publicUser, ROLES, studentPermissions } from '../access/policy.mjs';
import { hashPassword } from '../auth/password.mjs';
import { centerRecords } from '../center/center.mjs';
import { validateAvatar } from './avatar.mjs';

const publicRole = (code, state) => ({
  id: code, code, ...ROLES[code], status: 'active',
  permissions: studentPermissions(code, state),
  configurablePermissions: configurableStudentPermissions(code),
  dynamicRoutesList: publicUser({ role: code }, state).dynamicRoutesList,
});

export async function handleAccounts({ db, user, req, path, method, auth }) {
  const { authorize, requireAdmin, revoke } = auth;
    if (path === '/api/roles/routes' && method === 'GET') return apiResult(publicUser(user, db.state).dynamicRoutesList);
    if (path === '/api/roles' && method === 'GET') {
      requireAdmin(user);
      return apiResult(Object.keys(ROLES).map(code => publicRole(code, db.state)));
    }
    const roleMatch = path.match(/^\/api\/roles\/([a-z]+)$/);
    if (roleMatch && method === 'PUT') {
      requireAdmin(user);
      const code = roleMatch[1];
      if (!Object.hasOwn(ROLES, code)) fail(404, 'Role not found');
      if (code === 'admin') fail(403, 'Administrator permissions are protected');
      const allowed = configurableStudentPermissions(code);
      const { permissions } = await readBody(req);
      if (!Array.isArray(permissions) || permissions.length > allowed.length ||
          new Set(permissions).size !== permissions.length || permissions.some(action => !allowed.includes(action)) ||
          (permissions.includes('edit') && !permissions.includes('read'))) {
        fail(400, 'Invalid student record permissions');
      }
      const before = studentPermissions(code, db.state);
      const after = allowed.filter(action => permissions.includes(action));
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        db.state.studentRolePermissions ??= {};
        db.state.studentRolePermissions[code] = after;
        db.state.studentRolePermissionAudit ??= [];
        db.state.studentRolePermissionAudit.push({ role: code, changedBy: user.id, at: new Date().toISOString(), before, after });
        db.save();
      }
      return apiResult(publicRole(code, db.state));
    }
    if (path === '/api/users' || path.startsWith('/api/users/')) {
      requireAdmin(user);
      if (path === '/api/users' && method === 'GET') return apiResult(db.state.users.map(account => publicUser(account, db.state)));
      const match = path.match(/^\/api\/users\/([^/]+)$/);
      const target = match ? db.state.users.find(u => u.id === match[1]) : null;
      if (match && !target) fail(404, 'Account not found');
      if (match && method === 'DELETE') {
        if (target.id === user.id) fail(400, 'You cannot delete your own account');
        if (centerRecords(db.state, 'classes').some(item => item.teacherId === target.id)) fail(409, 'This teacher has class history');
        db.state.accessAudit ??= [];
        db.state.accessAudit.push({ userId: target.id, changedBy: user.id, at: new Date().toISOString(),
          before: { role: target.role, status: target.status, branchIds: target.branchIds ?? [], classIds: target.classIds ?? [], studentIds: target.studentIds ?? [] }, after: null });
        db.state.users = db.state.users.filter(u => u.id !== target.id); revoke(target.id); db.save(); return apiResult(null);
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
          return apiResult(publicUser(target, db.state));
        }
        const account = { id: randomUUID(), ...changes, createdAt: new Date().toISOString(), lastLogin: '' };
        db.state.users.push(account);
        db.state.accessAudit ??= [];
        db.state.accessAudit.push({ userId: account.id, changedBy: user.id, at: new Date().toISOString(), before: null,
          after: { role, status: input.status, canGrade, branchIds: changes.branchIds, classIds: changes.classIds, studentIds: changes.studentIds } });
        db.save(); return apiResult(publicUser(account, db.state));
      }
      fail(405, 'Method not allowed');
    }
  fail(404, 'API endpoint not found');
}
