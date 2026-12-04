import { isIP } from 'node:net';
import { sessionKey, webSessionCookie } from './session-key.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { fail, readBody, apiResult } from '../../shared/http.mjs';
import { text } from '../../shared/input.mjs';
import { can, publicUser } from '../access/policy.mjs';
import { validateAvatar } from '../accounts/avatar.mjs';
import { hashPassword, verifyPassword } from './password.mjs';

export function createAuth(db, { production = false, trustLoopbackProxy = false } = {}) {
  const loginAttempts = new Map();
  let nextAttemptCleanup = 0;
  const fakeHash = hashPassword(randomBytes(32).toString('hex'));
  const digest = token => createHash('sha256').update(token).digest('hex');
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

  const cookie = (value, maxAge) => [
    webSessionCookie + '=' + value, 'Path=/api', 'HttpOnly', 'SameSite=Strict',
    ...(production ? ['Secure'] : []),
    ...(maxAge === undefined ? [] : ['Max-Age=' + maxAge]),
  ].join('; ');

  async function handleAuth({ req, res, path, method }) {
    if (path === '/api/auth/login' && method === 'POST') {
      const input = await readBody(req);
      const username = text(input.username, 'Username', 40).toLowerCase();
      const password = text(input.password, 'Password', 128);
      const address = req.socket.remoteAddress;
      const forwarded = req.headers['x-real-ip'];
      const proxied = trustLoopbackProxy && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
      const key = proxied && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : address;
      const now = Date.now();
      if (now >= nextAttemptCleanup) {
        for (const [ip, attempt] of loginAttempts) if (attempt.until <= now) loginAttempts.delete(ip);
        nextAttemptCleanup = now + 60_000;
      }
      if (loginAttempts.get(key)?.until <= now) loginAttempts.delete(key);
      if (loginAttempts.size >= 10000 && !loginAttempts.has(key)) fail(503, 'Sign-in is busy. Try again shortly');
      const attempt = loginAttempts.get(key) || { count: 0, until: now + 15 * 60 * 1000 };
      if (attempt.count >= 20) fail(429, 'Too many sign-in attempts. Try again in 15 minutes');
      const user = db.state.users.find(item => item.username.toLowerCase() === username);
      const valid = verifyPassword(password, user?.passwordHash || fakeHash);
      if (!user || !valid || user.status !== 'active' || (production && password === '123456')) {
        attempt.count++; loginAttempts.set(key, attempt);
        fail(401, 'Incorrect username or password');
      }
      loginAttempts.delete(key);
      const token = randomBytes(32).toString('hex');
      const expiresIn = input.remember ? 7 * 24 * 60 * 60 * 1000 : 2 * 60 * 60 * 1000;
      db.state.sessions = db.state.sessions.filter(session => session.expiresAt > now);
      db.state.sessions.push({ key: digest(token), userId: user.id, expiresAt: now + expiresIn });
      user.lastLogin = new Date().toISOString(); db.save();
      if (req.headers['x-session-mode'] === 'cookie') {
        res.setHeader('Set-Cookie', cookie(token, input.remember ? Math.floor(expiresIn / 1000) : undefined));
        return apiResult({ expiresIn, user: publicUser(user, db.state) });
      }
      return apiResult({ token, refreshToken: randomBytes(32).toString('hex'), expiresIn, user: publicUser(user, db.state) });
    }


    const user = authorize(req);
    if (path === '/api/auth/me' && method === 'GET') return apiResult(publicUser(user, db.state));
    if (path === '/api/auth/avatar' && method === 'PUT') {
      const input = await readBody(req, 190000);
      const current = authorize(req);
      let avatar;
      try { avatar = validateAvatar(input.avatar); } catch (error) { fail(400, error.message); }
      // Identity always comes from the session, never an ID or role in input.
      current.avatar = avatar; db.save(); return apiResult(publicUser(current, db.state));
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      const key = sessionKey(req);
      db.state.sessions = db.state.sessions.filter(session => session.key !== key);
      db.save();
      res.setHeader('Set-Cookie', cookie('', 0));
      return apiResult(null);
    }
    if (path === '/api/auth/change-password' && method === 'POST') {
      const input = await readBody(req);
      const current = authorize(req);
      if (typeof input.oldPassword !== 'string' || !verifyPassword(input.oldPassword, current.passwordHash)) fail(400, 'Current password is incorrect');
      const password = text(input.newPassword, 'New password', 128);
      if (password.length < 8) fail(400, 'New password must contain at least 8 characters');
      current.passwordHash = hashPassword(password); revoke(current.id); db.save();
      res.setHeader('Set-Cookie', cookie('', 0));
      return apiResult(null, 'Password changed. Sign in again');
    }
    fail(404, 'API endpoint not found');
  }
  return { authorize, revoke, requireAdmin, requireAction, handleAuth };
}
