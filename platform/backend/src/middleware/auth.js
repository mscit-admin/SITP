import crypto from 'node:crypto';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { randomToken, sha256 } from '../services/crypto.js';
import { policy } from '../services/policy.js';
import { HttpError, forbidden, notFound } from '../utils/http.js';

// __Host-: accepted by browsers only over HTTPS, for path=/ and without a Domain.
export const cookieName = () => (config.session.secure ? '__Host-pmp_sid' : 'pmp_sid');
const cookieOptions = () => ({ httpOnly: true, sameSite: 'strict', secure: config.session.secure, path: '/' });

// Always a new token; the session the browser presented is revoked (no session fixation, and the password-step
// session never becomes a full one).
export async function createSession(req, res, userId, mfaStage = null) {
  const old = req.cookies?.[cookieName()];
  if (old) await query('UPDATE sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [sha256(old)]);
  const token = randomToken(), hours = (await policy()).session_hours;
  await query(`INSERT INTO sessions(id, user_id, mfa_stage, ip, user_agent, expires_at)
    VALUES ($1,$2,$3,$4,$5, now() + make_interval(hours => $6))`,
  [sha256(token), userId, mfaStage, req.ip, req.get('user-agent')?.slice(0, 300) ?? null, hours]);
  res.cookie(cookieName(), token, { ...cookieOptions(), maxAge: hours * 3600_000 });
}

export async function endSession(req, res) {
  if (req.session) await query('UPDATE sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [req.session.id]);
  res.clearCookie(cookieName(), cookieOptions());
}

export const revokeSessions = (db, userId, exceptId = '') =>
  db.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL', [userId, exceptId]);

// Under the rules of now, so a shorter length or idle time also applies to sessions that are already open.
export const LIVE = `s.revoked_at IS NULL AND s.expires_at > now() AND s.created_at > now() - make_interval(hours => $1)
  AND s.last_seen_at > now() - make_interval(mins => $2)`;
export const limits = async () => { const p = await policy(); return [p.session_hours, p.idle_minutes]; };

export const sessionIsLive = async id => (await query(`SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE ${LIVE} AND s.id = $3 AND u.is_active`, [...await limits(), id])).rowCount > 0;

// → live sessions, of one user or of all, also those that wait for the second step
export const liveSessions = async (userId = null) => (await query(`SELECT s.id, s.user_id, s.mfa_stage, s.ip, s.user_agent, s.created_at, s.last_seen_at,
    u.username, u.full_name FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE ${LIVE} AND u.is_active AND ($3::int IS NULL OR s.user_id = $3) ORDER BY u.full_name, u.id, s.last_seen_at DESC`, [...await limits(), userId])).rows;

// The id of a session is the hash of its cookie token: the browser gets this keyed reference instead.
let refKey;
const sessionRef = id => crypto.createHmac('sha256', refKey ??= Buffer.from(crypto.hkdfSync('sha256', config.appSecret, 'pmp', 'session-ref', 32)))
  .update(id).digest('hex').slice(0, 32);

const BROWSERS = [['Edge', /Edg(?:e|A|iOS)?\/(\d+)/], ['Opera', /OPR\/(\d+)/], ['Samsung Internet', /SamsungBrowser\/(\d+)/], ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
  ['Chrome', /(?:Chrome|CriOS)\/(\d+)/], ['Safari', /Version\/(\d+).* Safari\//]];
const SYSTEMS = [['iPhone', /iPhone/], ['iPad', /iPad/], ['Android', /Android/], ['Windows', /Windows/], ['ChromeOS', /CrOS/], ['macOS', /Mac OS X/], ['Linux', /Linux/]];
// "Firefox 162 · Windows"; null when neither is recognised
function deviceName(ua = '') {
  const b = BROWSERS.map(([n, re]) => [n, re.exec(ua ?? '')]).find(x => x[1]), os = SYSTEMS.find(([, re]) => re.test(ua ?? ''));
  return [b && `${b[0]} ${b[1][1]}`, os?.[0]].filter(Boolean).join(' · ') || null;
}
export const showSession = (req, s) => ({ ref: sessionRef(s.id), current: s.id === req.session.id, pending: !!s.mfa_stage,
  device: deviceName(s.user_agent), ip: s.ip, created_at: s.created_at, last_seen_at: s.last_seen_at });

// Every live session except `keepId`, of one user or of all → how many ended
export const endSessions = async (db, keepId, userId = null) => (await db.query(`UPDATE sessions s SET revoked_at = now()
  WHERE ${LIVE} AND s.id <> $3 AND ($4::int IS NULL OR s.user_id = $4)`, [...await limits(), keepId, userId])).rowCount;
// One session by its reference, never the one that asks → its row
export async function endOneSession(db, req, ref, userId = null) {
  const s = (await liveSessions(userId)).find(x => x.id !== req.session.id && sessionRef(x.id) === ref);
  if (!s || !(await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [s.id])).rowCount) throw notFound();
  return s;
}
// When the rules change: what has ended under the old or the new ones stays ended, also if they are loosened again.
export const endStaleSessions = (db, a, b) => db.query(`UPDATE sessions s SET revoked_at = now() WHERE s.revoked_at IS NULL AND s.expires_at > now() AND NOT (${LIVE})`,
  [Math.min(a.session_hours, b.session_hours), Math.min(a.idle_minutes, b.idle_minutes)]);

// Attaches req.user / req.session when the cookie names a live session of an active user.
export async function sessionMiddleware(req, res, next) {
  const token = req.cookies?.[cookieName()];
  if (!token) return next();
  const r = (await query(`SELECT s.id AS sid, s.mfa_stage, s.last_seen_at < now() - interval '30 seconds' AS touch,
      u.id, u.username, u.full_name, u.email, u.language, u.is_system_admin, u.must_change_password, u.totp_enabled
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE ${LIVE} AND s.id = $3 AND u.is_active`,
  [...await limits(), sha256(token)])).rows[0];
  if (!r) { res.clearCookie(cookieName(), cookieOptions()); return next(); }
  const { sid, mfa_stage, touch, ...user } = r;
  req.user = user;
  req.session = { id: sid, mfa_stage };
  if (touch) await query('UPDATE sessions SET last_seen_at=now() WHERE id=$1', [sid]);
  next();
}

// Password accepted; the 2FA step may still be pending.
export function requirePartial(req, res, next) {
  if (!req.user) throw new HttpError(401, 'not_authenticated');
  next();
}
// Fully signed in; a password set by an administrator may still have to be changed.
export function requireSession(req, res, next) {
  if (!req.user) throw new HttpError(401, 'not_authenticated');
  if (req.session.mfa_stage) throw new HttpError(401, 'mfa_required');
  next();
}
export function requireAuth(req, res, next) {
  requireSession(req, res, () => {
    if (req.user.must_change_password) throw new HttpError(403, 'password_change_required');
    next();
  });
}
export function requireAdmin(req, res, next) {
  if (!req.user.is_system_admin) throw forbidden();
  next();
}
