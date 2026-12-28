import { config } from '../config.js';
import { query } from '../db/pool.js';
import { randomToken, sha256 } from '../services/crypto.js';
import { HttpError, forbidden } from '../utils/http.js';

// __Host-: accepted by browsers only over HTTPS, for path=/ and without a Domain.
export const cookieName = () => (config.session.secure ? '__Host-pmp_sid' : 'pmp_sid');
const cookieOptions = () => ({ httpOnly: true, sameSite: 'strict', secure: config.session.secure, path: '/' });

// Always a new token; the session the browser presented is revoked (no session fixation, and the password-step
// session never becomes a full one).
export async function createSession(req, res, userId, mfaStage = null) {
  const old = req.cookies?.[cookieName()];
  if (old) await query('UPDATE sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [sha256(old)]);
  const token = randomToken();
  await query(`INSERT INTO sessions(id, user_id, mfa_stage, ip, user_agent, expires_at)
    VALUES ($1,$2,$3,$4,$5, now() + make_interval(hours => $6))`,
  [sha256(token), userId, mfaStage, req.ip, req.get('user-agent')?.slice(0, 300) ?? null, config.session.ttlHours]);
  res.cookie(cookieName(), token, { ...cookieOptions(), maxAge: config.session.ttlHours * 3600_000 });
}

export async function endSession(req, res) {
  if (req.session) await query('UPDATE sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [req.session.id]);
  res.clearCookie(cookieName(), cookieOptions());
}

export const revokeSessions = (db, userId, exceptId = '') =>
  db.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL', [userId, exceptId]);

// Attaches req.user / req.session when the cookie names a live session of an active user.
export async function sessionMiddleware(req, res, next) {
  const token = req.cookies?.[cookieName()];
  if (!token) return next();
  const r = (await query(`SELECT s.id AS sid, s.mfa_stage, s.last_seen_at < now() - interval '30 seconds' AS touch,
      u.id, u.username, u.full_name, u.email, u.language, u.is_system_admin, u.must_change_password, u.totp_enabled
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
      AND s.last_seen_at > now() - make_interval(mins => $2) AND u.is_active`,
  [sha256(token), config.session.idleMinutes])).rows[0];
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
