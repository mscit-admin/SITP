// One-time links to choose a password, sent by email: the invitation to a new account, or a new password for an old one,
// sent by an administrator or asked for on the sign-in page.
// A link proves the mailbox, not more: two-step verification is still asked for at the sign-in after it.
import { query } from '../db/pool.js';
import { HttpError, conflict } from '../utils/http.js';
import { publicBranding } from './branding.js';
import { randomToken, sha256 } from './crypto.js';
import { logAuth } from './logs.js';
import { mailSettings, send } from './mailer.js';
import { linkMail } from './mailtext.js';

const HOURS = { invite: 72, password: 24, forgot: 1 };
const FORGOT_DAY = 5;                                     // emails in 24 hours to one account, at least 5 minutes apart

export async function assertCanSend(user) {
  const s = await mailSettings();
  if (!s.enabled) throw conflict('email_off');
  if (!user.email) throw conflict('user_without_email');
  if (user.is_active === false) throw conflict('user_disabled');
  return s;
}
// → null, or why it was not sent. The link before it stops working either way.
// by: the name of who invites. An invitation says to which projects, with which role.
export async function sendLink(user, s, { asked = false, by = null } = {}) {
  const kind = !user.last_login_at ? 'invite' : asked ? 'forgot' : 'password', token = randomToken(), until = new Date(Date.now() + HOURS[kind] * 3600_000);
  await query(`INSERT INTO password_links(token_hash, user_id, expires_at, asked) VALUES ($1,$2,$3,$4)
    ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, asked = EXCLUDED.asked`, [sha256(token), user.id, until, asked]);
  const to = kind !== 'invite' ? [] : (await query(`SELECT p.name_ar, p.name_en, m.role FROM project_members m JOIN projects p ON p.id = m.project_id WHERE m.user_id = $1 AND p.status <> 'archived' ORDER BY m.added_at, p.id LIMIT 10`, [user.id])).rows;
  const error = await send(kind, user, linkMail({ lang: user.language, brand: await publicBranding(), base: s.base_url }, user, kind, token, until, { by, to }), s);
  if (error) await query('DELETE FROM password_links WHERE token_hash = $1', [sha256(token)]);     // not one sent meanwhile
  return error;
}
// "Forgot password?" for a name or address. Runs after the visitor was answered: what happens here only shows in the log.
export async function forgot(req, name) {
  const u = (await query(`SELECT * FROM users WHERE ${name.includes('@') ? 'lower(email)' : 'username'} = $1`, [name.toLowerCase()])).rows[0];
  // the name is not stored: it may be a password typed into the wrong field
  if (!u) return logAuth(req, { event: 'forgot_unknown_user', success: false });
  const reason = await sendForgotten(u);
  await logAuth(req, { user: u, event: reason ? 'forgot_refused' : 'forgot_link_sent', success: !reason, detail: reason && { reason } });
}
// → null, or why nothing was sent
async function sendForgotten(u) {
  if (!u.is_active) return 'user_disabled';
  if (!u.email) return 'user_without_email';
  if (u.is_system_admin && !u.totp_enabled) return 'admin_without_2fa';                    // a mailbox alone must not open such an account
  const s = await mailSettings();
  if (!s.enabled) return 'email_off';
  // anyone can type the name of a new colleague: their invitation stays as it is
  if (!u.last_login_at && (await query('SELECT 1 FROM password_links WHERE user_id = $1 AND expires_at > now()', [u.id])).rowCount) return 'invitation_open';
  // one statement, counted before sending: two requests at the same moment send one email
  const free = (await query(`UPDATE users SET forgot_sent = ARRAY(SELECT x FROM unnest(forgot_sent) x WHERE x > now() - interval '24 hours') || now()
    WHERE id = $1 AND (SELECT count(*) < $2 AND coalesce(max(x) < now() - interval '5 minutes', true) FROM unnest(forgot_sent) x WHERE x > now() - interval '24 hours')`,
  [u.id, FORGOT_DAY])).rowCount;
  return free ? (await sendLink(u, s, { asked: true }))?.code ?? null : 'forgot_too_often';
}
export const dropLinks = (db, userId) => db.query('DELETE FROM password_links WHERE user_id = $1', [userId]);

// → the account of a link that still works. db with lock: inside the change that uses it up.
export async function linkOwner(token, db = { query }, lock = false) {
  const u = typeof token === 'string' && /^[\w-]{43}$/.test(token) && (await db.query(`SELECT u.* FROM password_links l JOIN users u ON u.id = l.user_id
    WHERE l.token_hash = $1 AND l.expires_at > now() AND u.is_active
      AND NOT (l.asked AND u.is_system_admin AND NOT u.totp_enabled) ${lock ? 'FOR UPDATE' : ''}`, [sha256(token)])).rows[0];
  if (!u) throw new HttpError(400, 'link_invalid');
  return u;
}
