import { createHash } from 'node:crypto';

export const webSessionCookie = 'student_center_session';

export function webSessionToken(req) {
  const pair = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(webSessionCookie + '='));
  const token = pair?.slice(webSessionCookie.length + 1);
  return /^[a-f0-9]{64}$/.test(token ?? '') ? token : null;
}

export function sessionKey(req) {
  const match = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/);
  const token = req.headers.authorization ? match?.[1] : webSessionToken(req);
  return token ? createHash('sha256').update(token).digest('hex') : null;
}
