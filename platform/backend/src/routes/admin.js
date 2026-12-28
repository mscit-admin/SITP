// System administrators only: /api/users and /api/audit.
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { requireAdmin, revokeSessions } from '../middleware/auth.js';
import { auditPage } from '../services/auditlog.js';
import { temporaryPassword } from '../services/crypto.js';
import { clearFailures } from '../services/lockout.js';
import { verifyLogs } from '../services/logchain.js';
import { audit, diff } from '../services/logs.js';
import { hashPassword } from '../services/passwords.js';
import { bad, bool, conflict, idParam, notFound, oneOf, parse, text } from '../utils/http.js';

export const users = Router();
users.use(requireAdmin);

const username = (v, f) => {
  const u = text(50, { required: true })(v, f).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]+$/.test(u)) throw bad('invalid_username');
  return u;
};
const email = (v, f) => {
  if (v === null || v === '') return null;
  const e = text(200)(v, f);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad('invalid_email');
  return e;
};
const SPEC = { full_name: text(150, { required: true }), email, is_system_admin: bool, language: oneOf(['ar', 'en']) };
const PUBLIC = `id, username, full_name, email, is_system_admin, is_active, language, must_change_password, totp_enabled,
  locked_until > now() AS paused, last_login_at, created_at`;

users.get('/', async (req, res) => {
  res.json({ users: (await query(`SELECT ${PUBLIC}, (SELECT count(*)::int FROM project_members m WHERE m.user_id = u.id) AS projects
    FROM users u ORDER BY is_active DESC, full_name`)).rows });
});

// The temporary password is shown once to the administrator; the user must change it at the first sign-in.
users.post('/', async (req, res) => {
  const f = parse(req.body, { ...SPEC, username }, { required: ['username', 'full_name'] });
  const password = temporaryPassword(), hash = await hashPassword(password);
  const user = await tx(async db => {
    const cols = [...Object.keys(f), 'password_hash'];
    const row = (await db.query(`INSERT INTO users(${cols.join(', ')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING ${PUBLIC}`,
      [...Object.values(f), hash])).rows[0];
    await audit(db, req, { action: 'create', entity: 'user', entityId: row.id, label: row.username, after: f });
    return row;
  });
  res.status(201).json({ user, temporary_password: password });
});

const lockUser = async (db, id) => {
  // all administrators are locked first, in one order: two of them cannot remove each other at the same moment
  const admins = (await db.query('SELECT id FROM users WHERE is_system_admin AND is_active ORDER BY id FOR UPDATE')).rows.map(x => x.id);
  const u = (await db.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!u) throw notFound('user_not_found');
  return { u, lastAdmin: admins.length === 1 && admins[0] === id };
};

users.patch('/:id', async (req, res) => {
  const userId = idParam(req.params.id), f = parse(req.body, { ...SPEC, is_active: bool });
  await tx(async db => {
    const { u, lastAdmin } = await lockUser(db, userId);
    const change = diff(u, f);
    if (!change) return;
    const loses = change.after.is_active === false || change.after.is_system_admin === false;
    if (loses && lastAdmin) throw conflict('last_admin');
    const cols = Object.keys(change.after);
    await db.query(`UPDATE users SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [userId, ...Object.values(change.after)]);
    // also when rights are given: the next sign-in applies the 2FA rule for administrators
    if (loses || change.after.is_system_admin) await revokeSessions(db, userId);
    await audit(db, req, { action: 'update', entity: 'user', entityId: userId, label: u.username, ...change });
  });
  res.json({ ok: true });
});

users.post('/:id/reset-password', async (req, res) => {
  const userId = idParam(req.params.id);
  if (userId === req.user.id) throw bad('use_profile');
  const password = temporaryPassword(), hash = await hashPassword(password);
  await tx(async db => {
    const { u } = await lockUser(db, userId);
    await db.query('UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1', [userId, hash]);
    await clearFailures(userId, db);
    await revokeSessions(db, userId);
    await audit(db, req, { action: 'reset_password', entity: 'user', entityId: userId, label: u.username });
  });
  res.json({ temporary_password: password });
});

users.post('/:id/reset-2fa', async (req, res) => {
  const userId = idParam(req.params.id);
  if (userId === req.user.id) throw bad('use_profile');
  await tx(async db => {
    const { u } = await lockUser(db, userId);
    await db.query('UPDATE users SET totp_enabled = false, totp_secret = NULL, totp_last_step = NULL WHERE id = $1', [userId]);
    await db.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [userId]);
    await revokeSessions(db, userId);
    await audit(db, req, { action: 'reset_2fa', entity: 'user', entityId: userId, label: u.username });
  });
  res.json({ ok: true });
});

export const auditRoutes = Router();
auditRoutes.use(requireAdmin);
auditRoutes.get('/', async (req, res) => res.json(await auditPage(req.query)));
auditRoutes.get('/verify', async (req, res) => res.json(await verifyLogs()));
