// Auth primitives: secret hashing (entry codes) and signed session tokens.
// Uses only Node's built-in crypto — no bcrypt/jwt dependencies.

import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'crypto';

// --- Secret (entry code) hashing ---
export function hashSecret(secret, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(String(secret), salt, 32).toString('hex');
  return { salt, hash };
}

export function verifySecret(secret, salt, hash) {
  if (!salt || !hash) return false;
  const candidate = scryptSync(String(secret), salt, 32).toString('hex');
  const a = Buffer.from(candidate);
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// --- Signed session tokens (HMAC, stateless) ---
export function signToken(payload, secret, ttlSeconds = 60 * 60 * 24 * 30) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const data = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

// What a login was made with, so that changing it ends the login. Not reversible.
export const loginKey = (text, secret) =>
  createHmac('sha256', secret).update(`login:${text}`).digest('base64url').slice(0, 22);

export function verifyToken(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = createHmac('sha256', secret).update(data).digest('base64url');
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const body = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (body.exp && body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch {
    return null;
  }
}
