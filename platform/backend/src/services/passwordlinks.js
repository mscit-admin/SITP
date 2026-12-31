// One-time links to choose a password, sent by email: the invitation to a new account, or a new password for an old one.
// A link proves the mailbox, not more: two-step verification is still asked for at the sign-in after it.
import { query } from '../db/pool.js';
import { HttpError, conflict } from '../utils/http.js';
import { publicBranding } from './branding.js';
import { randomToken, sha256 } from './crypto.js';
import { mailSettings, send } from './mailer.js';
import { linkMail } from './mailtext.js';

const HOURS = { invite: 72, password: 24 };

export async function assertCanSend(user) {
  const s = await mailSettings();
  if (!s.enabled) throw conflict('email_off');
  if (!user.email) throw conflict('user_without_email');
  if (user.is_active === false) throw conflict('user_disabled');
  return s;
}
// → null, or why it was not sent. The link before it stops working either way.
export async function sendLink(user, s) {
  const kind = user.last_login_at ? 'password' : 'invite', token = randomToken(), until = new Date(Date.now() + HOURS[kind] * 3600_000);
  await query(`INSERT INTO password_links(token_hash, user_id, expires_at) VALUES ($1,$2,$3)
    ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`, [sha256(token), user.id, until]);
  const error = await send(kind, user, linkMail({ lang: user.language, brand: await publicBranding(), base: s.base_url }, user, kind, token, until), s);
  if (error) await dropLinks({ query }, user.id);
  return error;
}
export const dropLinks = (db, userId) => db.query('DELETE FROM password_links WHERE user_id = $1', [userId]);

// → the account of a link that still works. db with lock: inside the change that uses it up.
export async function linkOwner(token, db = { query }, lock = false) {
  const u = typeof token === 'string' && /^[\w-]{43}$/.test(token) && (await db.query(`SELECT u.* FROM password_links l JOIN users u ON u.id = l.user_id
    WHERE l.token_hash = $1 AND l.expires_at > now() AND u.is_active ${lock ? 'FOR UPDATE' : ''}`, [sha256(token)])).rows[0];
  if (!u) throw new HttpError(400, 'link_invalid');
  return u;
}
