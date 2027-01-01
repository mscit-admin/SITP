// System administrators only: /api/users.
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { requireAdmin, revokeSessions } from '../middleware/auth.js';
import { authLimiter } from '../middleware/common.js';
import { projectScope } from '../middleware/scope.js';
import { temporaryPassword } from '../services/crypto.js';
import { clearFailures } from '../services/lockout.js';
import { audit, diff } from '../services/logs.js';
import { assertCanSend, dropLinks, sendLink } from '../services/passwordlinks.js';
import { hashPassword } from '../services/passwords.js';
import { HttpError, bad, bool, conflict, id, idParam, integer, notFound, oneOf, parse, text } from '../utils/http.js';
import { accountOf, inviteNew } from '../services/invitations.js';
import { addMember, address, enrol, removeMember, role, setRole } from './members.js';

const users = Router();
users.use(requireAdmin);

export const username = (v, f) => {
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
const orNull = check => (v, f) => (v === null || v === '' ? null : check(text(40)(v, f), f) || null);
const employeeNo = orNull(s => s);
const phone = orNull(s => {
  const n = s.replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660);
  if (n && (!/^\+?[\d\s()-]+$/.test(n) || n.replace(/\D/g, '').length < 5)) throw bad('invalid_phone');
  return n;
});
export const SPEC = { full_name: text(150, { required: true }), email, employee_no: employeeNo, phone, job_title: text(100), department: text(100), is_system_admin: bool, language: oneOf(['ar', 'en']) };
export const PUBLIC = `id, username, full_name, email, employee_no, phone, job_title, department, is_system_admin, is_active, language, must_change_password, totp_enabled,
  locked_until > now() AS paused, last_login_at, created_at, manager_id, annual_leave_days`;
// On the form only, not in the import: the direct manager, and annual leave other than in the settings (services/attendance.js).
const STAFF = { manager_id: (v, f) => (v === null ? null : id(v, f)), annual_leave_days: (v, f) => (v === null ? null : integer(0, 366)(v, f)) };
const checkManager = async (db, managerId, userId = null) => {
  if (managerId === userId) throw bad('manager_self');
  if (!(await db.query('SELECT 1 FROM users WHERE id = $1 AND is_active', [managerId])).rowCount) throw bad('manager_not_found');
};

users.get('/', async (req, res) => {
  res.json({ users: (await query(`SELECT ${PUBLIC}, (SELECT count(*)::int FROM project_members m WHERE m.user_id = u.id) AS projects
    FROM users u ORDER BY is_active DESC, full_name`)).rows });
});

// One account with its project memberships, and the projects it can still be added to.
users.get('/:id', async (req, res) => {
  const userId = idParam(req.params.id);
  const user = (await query(`SELECT ${PUBLIC}, (SELECT full_name FROM users m WHERE m.id = u.manager_id) AS manager FROM users u WHERE id = $1`, [userId])).rows[0];
  if (!user) throw notFound('user_not_found');
  const memberships = (await query(`SELECT p.id, p.code, p.name_ar, p.name_en, p.status, m.role, m.added_at,
      (SELECT count(*)::int FROM tasks t WHERE t.project_id = m.project_id AND t.assignee_id = m.user_id) AS assigned
    FROM project_members m JOIN projects p ON p.id = m.project_id WHERE m.user_id = $1 ORDER BY (p.status = 'archived'), p.name_ar, p.id`, [userId])).rows;
  const available = (await query(`SELECT p.id, p.code, p.name_ar, p.name_en FROM projects p WHERE p.status <> 'archived'
    AND NOT EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $1) ORDER BY p.name_ar, p.id`, [userId])).rows;
  res.json({ user, memberships, available });
});

// The same rules as the members page of the project (routes/members.js).
const roleOf = req => parse(req.body, { role }, { required: ['role'] }).role;
users.post('/:id/projects/:projectId', projectScope, async (req, res) => {
  await addMember(req, idParam(req.params.id), roleOf(req));
  res.status(201).json({ ok: true });
});
users.patch('/:id/projects/:projectId', projectScope, async (req, res) => {
  await setRole(req, idParam(req.params.id), roleOf(req));
  res.json({ ok: true });
});
users.delete('/:id/projects/:projectId', projectScope, async (req, res) => {
  await removeMember(req, idParam(req.params.id));
  res.json({ ok: true });
});

// The temporary password is shown once to the administrator; the user must change it at the first sign-in.
// send_link: an email with a link to choose one instead. The account stays also when the email could not be sent.
users.post('/', async (req, res) => {
  const { send_link: byEmail, ...f } = parse(req.body, { ...SPEC, ...STAFF, username, send_link: bool }, { required: ['username', 'full_name'] });
  const mail = byEmail && await assertCanSend({ email: f.email });
  const password = temporaryPassword(), hash = await hashPassword(password);
  const user = await tx(async db => {
    if (f.manager_id) await checkManager(db, f.manager_id);
    const cols = [...Object.keys(f), 'password_hash'];
    const row = (await db.query(`INSERT INTO users(${cols.join(', ')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING ${PUBLIC}`,
      [...Object.values(f), hash])).rows[0];
    await audit(db, req, { action: 'create', entity: 'user', entityId: row.id, label: row.username, after: f });
    return row;
  });
  if (!mail) return res.status(201).json({ user, temporary_password: password });
  const error = await sendLink(user, mail, { by: req.user.full_name });
  res.status(201).json({ user, link_sent: !error, link_error: error?.code ?? null });
});

// An invitation by name and email, with a role in each of the chosen projects. Someone who has an account is only added to them.
const places = (v, f) => {
  if (!Array.isArray(v) || v.length > 20) throw bad('invalid_field', { field: f });
  const list = v.map(x => parse(x, { project_id: id, role }, { required: ['project_id', 'role'] })).sort((a, b) => a.project_id - b.project_id);
  if (new Set(list.map(x => x.project_id)).size !== list.length) throw bad('invalid_field', { field: f });
  return list;
};
users.post('/invite', authLimiter, async (req, res) => {
  const { projects = [], ...f } = parse(req.body, { full_name: SPEC.full_name, email: address, language: SPEC.language, is_system_admin: bool, projects: places }, { required: ['full_name', 'email'] });
  const there = await accountOf(f.email), open = new Set((await query(`SELECT id FROM projects WHERE id = ANY($1) AND status <> 'archived'`, [projects.map(p => p.project_id)])).rows.map(p => p.id));
  if (projects.some(p => !open.has(p.project_id))) throw notFound('project_not_found');
  const at = projectId => Object.create(req, { scope: { value: { projectId, role: 'admin', can: () => true } } });      // requireAdmin: every permission
  if (there) {
    if (!there.is_active) throw conflict('user_disabled');
    if (f.is_system_admin || !projects.length) throw conflict('email_taken');
    const had = new Set((await query('SELECT project_id FROM project_members WHERE user_id = $1', [there.id])).rows.map(m => m.project_id)), fresh = projects.filter(p => !had.has(p.project_id));
    if (!fresh.length) throw conflict('already_member');
    for (const p of fresh) await addMember(at(p.project_id), there.id, p.role);
    return res.status(201).json({ added: true, user: { id: there.id, full_name: there.full_name, username: there.username } });
  }
  res.status(201).json(await inviteNew(req, { language: req.user.language, ...f }, async (db, userId) => {
    for (const p of projects) {
      const { status } = (await db.query('SELECT status FROM projects WHERE id = $1 FOR SHARE', [p.project_id])).rows[0];
      if (status === 'archived') throw conflict('project_archived');
      await enrol(db, at(p.project_id), userId, p.role);
    }
  }));
});

// A link to choose a password, by email: the invitation again, or a new password. The current one works until then.
users.post('/:id/send-link', authLimiter, async (req, res) => {
  const userId = idParam(req.params.id);
  if (userId === req.user.id) throw bad('use_profile');
  const user = (await query(`SELECT ${PUBLIC} FROM users WHERE id = $1`, [userId])).rows[0];
  if (!user) throw notFound('user_not_found');
  const error = await sendLink(user, await assertCanSend(user), { by: req.user.full_name });
  if (error) throw new HttpError(422, error.code, { reply: error.reply });
  await tx(db => audit(db, req, { action: 'send_link', entity: 'user', entityId: userId, label: user.username }));
  res.json({ ok: true });
});

const lockUser = async (db, id) => {
  // all administrators are locked first, in one order: two of them cannot remove each other at the same moment
  const admins = (await db.query('SELECT id FROM users WHERE is_system_admin AND is_active ORDER BY id FOR UPDATE')).rows.map(x => x.id);
  const u = (await db.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!u) throw notFound('user_not_found');
  return { u, lastAdmin: admins.length === 1 && admins[0] === id };
};

users.patch('/:id', async (req, res) => {
  const userId = idParam(req.params.id), f = parse(req.body, { ...SPEC, ...STAFF, is_active: bool });
  await tx(async db => {
    const { u, lastAdmin } = await lockUser(db, userId);
    const change = diff(u, f);
    if (!change) return;
    const loses = change.after.is_active === false || change.after.is_system_admin === false;
    if (loses && lastAdmin) throw conflict('last_admin');
    if (change.after.manager_id) await checkManager(db, change.after.manager_id, userId);
    const cols = Object.keys(change.after);
    await db.query(`UPDATE users SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [userId, ...Object.values(change.after)]);
    // also when rights are given: the next sign-in applies the 2FA rule for administrators
    if (loses || change.after.is_system_admin) await revokeSessions(db, userId);
    if (loses || 'email' in change.after) await dropLinks(db, userId);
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
    await dropLinks(db, userId);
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

export default users;
