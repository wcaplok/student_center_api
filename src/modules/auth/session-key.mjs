import { createHash } from 'node:crypto';

export function sessionKey(req) {
  const match = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/);
  return match ? createHash('sha256').update(match[1]).digest('hex') : null;
}
