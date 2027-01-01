// Inviting someone by name and email: to the platform, and at once to projects with a role in each. A new address gets an
// account and a link to choose a password (services/passwordlinks.js); an address that has an account is only added.
import { query, tx } from '../db/pool.js';
import { conflict, notFound } from '../utils/http.js';
import { temporaryPassword } from './crypto.js';
import { audit } from './logs.js';
import { mailSettings } from './mailer.js';
import { sendLink } from './passwordlinks.js';
import { hashPassword } from './passwords.js';

const A_DAY = 30;                                         // people one person may invite in 24 hours, system administrators excepted
const LOCK = 7203031;

// A name to sign in with, from the address: the part before the @, made unique with a number.
async function freeUsername(db, email) {
  const base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]+/g, '.').replace(/^[._-]+|[._-]+$/g, '').slice(0, 40), root = base.length > 1 ? base : 'user';
  const used = new Set((await db.query(`SELECT username FROM users WHERE username = $1 OR (starts_with(username, $1) AND substr(username, length($1) + 1) ~ '^[0-9]+$')`, [root])).rows.map(r => r.username));
  for (let n = 1; ; n++) { const name = n === 1 ? root : root + n; if (!used.has(name)) return name; }
}

export const accountOf = async email => (await query('SELECT id, username, full_name, is_active FROM users WHERE lower(email) = lower($1)', [email])).rows[0];

// f: { email, full_name, language, is_system_admin? }; join(db, userId): adds them to projects in the same transaction.
// → { user, link_error }. The account stays also when the email could not be sent: the invitation is sent again from the lists.
export async function inviteNew(req, f, join) {
  if (!(await mailSettings()).enabled) throw conflict('email_off');
  const hash = await hashPassword(temporaryPassword());   // nobody knows it: the link is the way in
  const user = await tx(async db => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    if (!req.user.is_system_admin && (await db.query(`SELECT count(*)::int AS n FROM users WHERE invited_by = $1 AND created_at > now() - interval '24 hours'`, [req.user.id])).rows[0].n >= A_DAY) throw conflict('invite_limit', { max: A_DAY });
    const all = { username: await freeUsername(db, f.email), ...f, password_hash: hash, invited_by: req.user.id }, cols = Object.keys(all);
    const row = (await db.query(`INSERT INTO users(${cols.join(', ')}, invited_at) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(', ')}, now()) RETURNING id, username, full_name, email, language, last_login_at`, Object.values(all))).rows[0];
    await join(db, row.id);
    await audit(db, req, { action: 'invite', entity: 'user', entityId: row.id, label: row.username, after: { username: row.username, ...f } });
    return row;
  });
  const error = await sendLink(user, await mailSettings(), { by: req.user.full_name });
  return { user: { id: user.id, username: user.username, full_name: user.full_name, email: user.email }, link_error: error?.code ?? null };
}

// The invitation once more, to someone who has never signed in. At most every 5 minutes.
export async function inviteAgain(req, userId, projectId) {
  const s = await mailSettings();
  if (!s.enabled) throw conflict('email_off');
  const u = (await query(`SELECT id, username, full_name, email, language, last_login_at, is_active FROM users WHERE id = $1`, [userId])).rows[0];
  if (!u) throw notFound('user_not_found');
  if (u.last_login_at) throw conflict('already_signed_in');
  if (!u.email) throw conflict('user_without_email');
  if (!u.is_active) throw conflict('user_disabled');
  await tx(async db => {
    if (!(await db.query(`UPDATE users SET invited_at = now() WHERE id = $1 AND (invited_at IS NULL OR invited_at < now() - interval '5 minutes')`, [u.id])).rowCount) throw conflict('invite_too_soon');
    await audit(db, req, { projectId, action: 'send_link', entity: 'user', entityId: u.id, label: u.username });
  });
  return { link_error: (await sendLink(u, s, { by: req.user.full_name }))?.code ?? null };
}
