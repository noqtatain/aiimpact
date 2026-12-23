import { scryptSync, randomBytes, timingSafeEqual, createHash, randomInt } from 'node:crypto';
import { one, run, now } from './db.js';

const SESSION_HOURS = 12;

export function hashSecret(secret) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(secret, salt, 32).toString('hex')}`;
}
export function verifySecret(secret, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const a = scryptSync(String(secret), Buffer.from(salt, 'hex'), 32);
  return timingSafeEqual(a, Buffer.from(hash, 'hex'));
}

// Unambiguous alphabet (no 0/O, 1/I/L) so codes can be read aloud or printed on slips.
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const randomCode = (n) => Array.from({ length: n }, () => ALPHA[randomInt(ALPHA.length)]).join('');

const sha = (s) => createHash('sha256').update(s).digest('hex');

export function createSession(userId, hours = SESSION_HOURS) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + hours * 3600e3).toISOString();
  run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha(token), userId, expires);
  return token;
}
export const destroySession = (token) => token && run('DELETE FROM sessions WHERE token_hash = ?', sha(token));

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
}

// Staff and participants have separate session cookies, so a researcher can open the analytics in another tab
// while taking the study without ending the participant session. Staff context: staff APIs, or the staff UI
// (which sends x-staff: 1).
export const isStaffReq = (req) => /^\/api\/(admin|eval)\//.test(req.path) || req.get('x-staff') === '1';
export const cookieName = (staff) => (staff ? 'ssid' : 'sid');
export const sessionCookie = (token, secure, hours = SESSION_HOURS, staff = false) =>
  `${cookieName(staff)}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${hours * 3600}${secure ? '; Secure' : ''}`;

export function loadUser(req, _res, next) {
  req.token = readCookie(req, cookieName(isStaffReq(req)));
  if (req.token) {
    req.user = one(`SELECT u.id, u.role, u.username FROM sessions s JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`, sha(req.token), now());
  }
  next();
}

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Not permitted for your role.' });
  next();
};

// ponytail: in-memory login throttle, resets on restart; move to the DB if you run more than one process.
const fails = new Map();
export function loginThrottled(key, max = 10) {
  const f = fails.get(key);
  return f && f.count >= max && Date.now() - f.first < 15 * 60e3;
}
export function noteLoginFailure(key) {
  const f = fails.get(key);
  if (!f || Date.now() - f.first > 15 * 60e3) fails.set(key, { count: 1, first: Date.now() });
  else f.count++;
}
export const clearLoginFailures = (key) => fails.delete(key);
