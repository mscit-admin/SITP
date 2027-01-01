import { Router } from 'express';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { query, tx } from '../db/pool.js';
import { createSession, endOneSession, endSession, endSessions, liveSessions, requireAuth, requirePartial, requireSession, revokeSessions, showSession } from '../middleware/auth.js';
import { authLimiter } from '../middleware/common.js';
import { partOf, signedIn, signedOut } from '../services/attendance.js';
import { projectsWith } from '../services/access.js';
import { decrypt, encrypt, recoveryCodes, recoveryHash } from '../services/crypto.js';
import { clearFailures, isPaused, pausedError, registerFailure, serialize } from '../services/lockout.js';
import { logAuth, logger } from '../services/logs.js';
import { mailSettings } from '../services/mailer.js';
import { dropLinks, forgot, linkOwner } from '../services/passwordlinks.js';
import { checkPolicy, dummyHash, hashPassword, verifyPassword } from '../services/passwords.js';
import { mfaRequired, passwordMin, policy } from '../services/policy.js';
import { generateSecret, otpauthUri, verifyTotp } from '../services/totp.js';
import { HttpError, bad, oneOf, parse, str, text } from '../utils/http.js';

const r = Router();
const userKey = id => 'user:' + id;
const loadUser = async id => (await query('SELECT * FROM users WHERE id=$1', [id])).rows[0];

// Checks and consumes the authenticator or recovery code of the request.
async function useSecondFactor(u, body) {
  const recovery = str(body?.recovery_code, 40);
  if (recovery) {
    return (await query('UPDATE user_recovery_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL',
      [u.id, recoveryHash(recovery)])).rowCount > 0;
  }
  const step = u.totp_secret ? verifyTotp(decrypt(u.totp_secret, u.id), str(body?.code, 20)) : null;
  // conditional: a code works once, even when sent twice at the same moment
  return step !== null && (await query(`UPDATE users SET totp_last_step=$2
    WHERE id=$1 AND (totp_last_step IS NULL OR totp_last_step < $2)`, [u.id, step])).rowCount > 0;
}

async function completeSignIn(req, res, u) {
  await logAuth(req, { user: u, event: 'login', success: true });     // no session without its log row
  await createSession(req, res, u.id);
  await clearFailures(u.id);
  await query('UPDATE users SET last_login_at=now() WHERE id=$1', [u.id]);
  await signedIn(u.id);
}

r.post('/login', authLimiter, async (req, res) => {
  const name = str(req.body?.username, 200).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!name || !password) throw bad('missing_credentials');
  const found = (await query(`SELECT id FROM users WHERE ${name.includes('@') ? 'lower(email)' : 'username'} = $1`, [name])).rows[0];
  const stage = await serialize(found ? userKey(found.id) : 'name:' + name, async () => {
    const u = found && await loadUser(found.id);
    // Unknown, paused and disabled accounts answer exactly like a wrong password, after the same bcrypt work.
    if (!u || isPaused(u) || !u.is_active) {
      await verifyPassword(password, await dummyHash());
      // an unknown name is not stored: it may be a password typed into the wrong field
      await logAuth(req, { user: u, event: !u ? 'login_unknown_user' : u.is_active ? 'login_while_paused' : 'login_disabled_user', success: false });
      throw new HttpError(401, 'invalid_credentials');
    }
    if (!(await verifyPassword(password, u.password_hash))) {
      await registerFailure(req, u, 'login_bad_password');
      throw new HttpError(401, 'invalid_credentials');
    }
    const next = u.totp_enabled ? 'verify' : mfaRequired(await policy(), u) ? 'enroll' : null;
    if (next) {
      await logAuth(req, { user: u, event: 'password_ok_2fa_pending', success: true });
      await createSession(req, res, u.id, next);
    } else await completeSignIn(req, res, u);
    return next;
  });
  res.json({ stage: stage ?? 'done' });
});

r.post('/2fa/verify', authLimiter, requirePartial, async (req, res) => {
  if (req.session.mfa_stage !== 'verify') throw bad('mfa_not_pending');
  await serialize(userKey(req.user.id), async () => {
    const u = await loadUser(req.user.id);
    if (!u.totp_enabled) throw bad('mfa_not_pending');
    if (isPaused(u)) throw pausedError(u);
    if (!(await useSecondFactor(u, req.body))) {
      await registerFailure(req, u, '2fa_bad_code');
      throw bad('invalid_code');
    }
    await completeSignIn(req, res, u);
  });
  res.json({ stage: 'done' });
});

// Current password (and, with 2FA on, a code) before a sensitive change. Failures count like failed sign-ins and,
// once the account is paused, end this session: a stolen session is not a way to guess the password.
export const reauth = (req, { code = false } = {}) => serialize(userKey(req.user.id), async () => {
  const u = await loadUser(req.user.id);
  if (isPaused(u)) throw pausedError(u);
  const given = code && u.totp_enabled;
  if (given && !str(req.body?.code) && !str(req.body?.recovery_code)) throw bad('mfa_code_required');
  const okPassword = await verifyPassword(typeof req.body?.current_password === 'string' ? req.body.current_password : '', u.password_hash);
  if (okPassword && (!given || await useSecondFactor(u, req.body))) return u;
  const f = await registerFailure(req, u, okPassword ? 'reauth_bad_code' : 'reauth_bad_password');
  if (isPaused(f)) {
    await query('UPDATE sessions SET revoked_at=now() WHERE id=$1', [req.session.id]);
    throw pausedError(f);
  }
  throw bad(okPassword ? 'invalid_code' : 'wrong_password');
});

// At sign-in the password was just checked; from a full session it is asked again.
const enrolment = async req => {
  if (req.session.mfa_stage === 'verify') throw new HttpError(401, 'mfa_required');
  if (req.user.totp_enabled) throw bad('mfa_already_enabled');
};
r.post('/2fa/setup', authLimiter, requirePartial, async (req, res) => {
  await enrolment(req);
  if (!req.session.mfa_stage) await reauth(req);
  const secret = generateSecret();
  await query('UPDATE users SET totp_secret=$2 WHERE id=$1 AND NOT totp_enabled', [req.user.id, encrypt(secret, req.user.id)]);
  const uri = otpauthUri({ secret, account: req.user.username, issuer: config.mfa.issuer });
  res.json({ secret, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
});
r.post('/2fa/enable', authLimiter, requirePartial, async (req, res) => {
  await enrolment(req);
  const codes = await serialize(userKey(req.user.id), async () => {
    const u = await loadUser(req.user.id);
    if (u.totp_enabled) throw bad('mfa_already_enabled');
    const step = u.totp_secret ? verifyTotp(decrypt(u.totp_secret, u.id), str(req.body?.code, 20)) : null;
    if (step === null) throw bad('invalid_code');
    const fresh = recoveryCodes();
    await tx(async db => {
      await db.query('UPDATE users SET totp_enabled=true, totp_last_step=$2 WHERE id=$1', [u.id, step]);
      await saveRecoveryCodes(db, u.id, fresh);
      await logAuth(req, { db, user: u, event: '2fa_enabled', success: true });
    });
    if (req.session.mfa_stage) await completeSignIn(req, res, u);
    return fresh;
  });
  res.json({ recovery_codes: codes });
});
async function saveRecoveryCodes(db, userId, codes) {
  await db.query('DELETE FROM user_recovery_codes WHERE user_id=$1', [userId]);
  await db.query('INSERT INTO user_recovery_codes(user_id, code_hash) SELECT $1, unnest($2::text[])', [userId, codes.map(recoveryHash)]);
}

r.post('/2fa/disable', authLimiter, requireAuth, async (req, res) => {
  if (mfaRequired(await policy(), req.user)) throw bad('mfa_required_by_policy');
  if (!req.user.totp_enabled) throw bad('mfa_not_enabled');
  await reauth(req, { code: true });
  await tx(async db => {
    await db.query('UPDATE users SET totp_enabled=false, totp_secret=NULL, totp_last_step=NULL WHERE id=$1', [req.user.id]);
    await db.query('DELETE FROM user_recovery_codes WHERE user_id=$1', [req.user.id]);
    await revokeSessions(db, req.user.id, req.session.id);
    await logAuth(req, { db, user: req.user, event: '2fa_disabled', success: true });
  });
  res.json({ ok: true });
});
r.post('/2fa/recovery-codes', authLimiter, requireAuth, async (req, res) => {
  if (!req.user.totp_enabled) throw bad('mfa_not_enabled');
  await reauth(req, { code: true });
  const codes = recoveryCodes();
  await tx(async db => {
    await saveRecoveryCodes(db, req.user.id, codes);
    await logAuth(req, { db, user: req.user, event: '2fa_recovery_codes_renewed', success: true });
  });
  res.json({ recovery_codes: codes });
});

r.get('/me', async (req, res) => {
  const byEmail = (await mailSettings()).enabled;         // whether the sign-in page offers a new password by email
  if (!req.user) return res.json({ stage: 'signed_out', forgot: byEmail });
  // password step only: nothing about the account beyond what the 2FA screen needs
  if (req.session.mfa_stage) return res.json({ stage: req.session.mfa_stage, forgot: byEmail, user: { username: req.user.username, language: req.user.language } });
  const left = (await query('SELECT count(*)::int AS n FROM user_recovery_codes WHERE user_id=$1 AND used_at IS NULL', [req.user.id])).rows[0].n, p = await policy();
  res.json({ stage: 'done', forgot: byEmail, user: { ...req.user, dashboard: (await projectsWith(req.user, 'task.view')).length > 0, attendance: await partOf(req.user), recovery_codes_left: left, mfa_required: mfaRequired(p, req.user),
    password_min: passwordMin(p, req.user.is_system_admin) } });
});

r.post('/logout', async (req, res) => {
  await endSession(req, res);
  if (req.user) await logAuth(req, { user: req.user, event: 'logout', success: true });
  const stays = req.user && !req.session.mfa_stage && await signedOut(req.user.id);
  res.json({ ok: true, ...(stays ? { still_present: true } : {}) });
});

// The user's own sessions
r.get('/sessions', requireAuth, async (req, res) => {
  res.json({ sessions: (await liveSessions(req.user.id)).map(s => showSession(req, s)) });
});
r.delete('/sessions', requireAuth, async (req, res) => {
  res.json({ ended: await tx(async db => {
    const n = await endSessions(db, req.session.id, req.user.id);
    if (n) await logAuth(req, { db, user: req.user, event: 'other_sessions_ended', success: true, detail: { sessions_ended: n } });
    return n;
  }) });
});
r.delete('/sessions/:ref', requireAuth, async (req, res) => {
  await tx(async db => {
    const { device, ip } = showSession(req, await endOneSession(db, req, req.params.ref, req.user.id));
    await logAuth(req, { db, user: req.user, event: 'session_ended', success: true, detail: { device, ip } });
  });
  res.json({ ok: true });
});

r.post('/change-password', authLimiter, requireSession, async (req, res) => {
  const next = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
  const u = await reauth(req);
  const reasons = checkPolicy(next, { username: u.username, min: passwordMin(await policy(), u.is_system_admin) });
  if (reasons.length) throw bad('weak_password', { reasons });
  if (await verifyPassword(next, u.password_hash)) throw bad('password_reused');
  const hash = await hashPassword(next);
  await tx(async db => {
    await db.query('UPDATE users SET password_hash=$2, must_change_password=false WHERE id=$1', [u.id, hash]);
    await dropLinks(db, u.id);
    await revokeSessions(db, u.id, req.session.id);
    await logAuth(req, { db, user: u, event: 'password_changed', success: true });
  });
  res.json({ ok: true });
});

// The same answer at the same moment for every name: nothing is looked up before it is given.
r.post('/forgot', authLimiter, (req, res) => {
  const { username } = parse(req.body, { username: text(200, { required: true }) }, { required: ['username'] });
  res.json({ ok: true });
  forgot(req, username).catch(e => logger.error({ err: e.message }, 'request for a new password failed'));
});

// The link of an invitation or of a new password (services/passwordlinks.js). It signs nobody in.
r.post('/link', authLimiter, async (req, res) => {
  const u = await linkOwner(req.body?.token);
  res.json({ username: u.username, language: u.language, password_min: passwordMin(await policy(), u.is_system_admin) });
});
r.post('/link/password', authLimiter, async (req, res) => {
  const next = typeof req.body?.new_password === 'string' ? req.body.new_password : '', u = await linkOwner(req.body?.token);
  const reasons = checkPolicy(next, { username: u.username, min: passwordMin(await policy(), u.is_system_admin) });
  if (reasons.length) throw bad('weak_password', { reasons });
  if (await verifyPassword(next, u.password_hash)) throw bad('password_reused');
  const hash = await hashPassword(next);
  await tx(async db => {
    await linkOwner(req.body.token, db, true);            // again, locked: a link works once
    await db.query('UPDATE users SET password_hash=$2, must_change_password=false WHERE id=$1', [u.id, hash]);
    await dropLinks(db, u.id);
    await clearFailures(u.id, db);
    await revokeSessions(db, u.id, '');
    await logAuth(req, { db, user: u, event: 'password_set_by_link', success: true });
  });
  res.json({ ok: true, username: u.username });
});

r.put('/language', requireSession, async (req, res) => {
  const { language } = parse(req.body, { language: oneOf(['ar', 'en']) }, { required: ['language'] });
  await query('UPDATE users SET language=$2 WHERE id=$1', [req.user.id, language]);
  res.json({ ok: true });
});

export default r;
