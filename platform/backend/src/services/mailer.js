// Outgoing email over SMTP (settings key `email`). The password is stored encrypted and never leaves the server.
import net from 'node:net';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { bad } from '../utils/http.js';
import { decrypt, encrypt } from './crypto.js';
import { logger } from './logs.js';
import { getSettings } from './settings.js';

export const KEY = 'email';
export const DEFAULTS = { enabled: false, host: '', port: 587, security: 'starttls', username: '', password: '', from_address: '', reply_to: '', base_url: '', digest_hour: 8 };
export const SECURITY = ['starttls', 'tls', 'none'];
// Where mail goes, as whom, and where its links lead: a change needs the administrator's password.
export const CONNECTION = ['host', 'port', 'security', 'username', 'password', 'from_address', 'base_url'];
export const mailSettings = () => getSettings(KEY, DEFAULTS);
export const sealPassword = p => (p ? encrypt(p, KEY, 'smtp') : '');

// Field validators for parse()
export const isAddress = s => s.length <= 200 && /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/.test(s);
export const hostName = (v, field) => {
  const h = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (h && !net.isIP(h) && !/^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(h)) throw bad('invalid_field', { field });
  return h;
};
export const origin = (v, field) => {
  if (v === '') return '';
  let u;
  try { u = new URL(v); } catch { throw bad('invalid_field', { field }); }
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && config.env !== 'production')) || u.username || u.password) throw bad('invalid_field', { field });
  return u.origin;
};

// The settings must be able to send. Credentials never travel in clear text.
export function assertUsable(s) {
  for (const field of ['host', 'from_address', 'base_url']) if (!s[field]) throw bad('field_required', { field });
  if (s.username && !s.password) throw bad('field_required', { field: 'password' });
}

const transport = s => nodemailer.createTransport({
  host: s.host, port: s.port, secure: s.security === 'tls', requireTLS: s.security === 'starttls', ignoreTLS: s.security === 'none',
  ...(s.username ? { auth: { user: s.username, pass: decrypt(s.password, KEY, 'smtp') } } : {}),
  dnsTimeout: 8000, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15_000, disableFileAccess: true, disableUrlAccess: true,
});

// What went wrong, in one word. scope: 'message' (this address or text only) or 'server' (nothing can be sent now);
// final: trying again would not help. said: the answer of the mail server, for administrators only.
export function explain(e) {
  const recipient = e.code === 'EENVELOPE' && ['RCPT TO', 'API'].includes(e.command);
  const code = recipient ? 'mail_recipient' : /certificate|self[- ]signed|altname/i.test(e.message) ? 'mail_certificate' : { EAUTH: 'mail_login', ENOAUTH: 'mail_login', ETLS: 'mail_tls', EDNS: 'mail_host', ETIMEDOUT: 'mail_timeout',
    ESOCKET: 'mail_connect', ECONNECTION: 'mail_connect', ECONNREFUSED: 'mail_connect', EPROTOCOL: 'mail_connect', EENVELOPE: 'mail_refused', EMESSAGE: 'mail_refused' }[e.code] ?? 'mail_failed';
  return { code, scope: recipient || e.code === 'EMESSAGE' || e.command === 'DATA' ? 'message' : 'server', final: recipient && !(e.responseCode < 500), reply: e.responseCode || null,
    said: typeof e.response === 'string' ? e.response.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 300) || null : null };
}

// → null when the mail server accepted it, otherwise explain(). mail: { subject, text, html, name }
export async function send(kind, to, mail, s) {
  let error = null;
  try {
    const { subject, text, html, name } = mail, t = transport(s);
    try {
      await t.sendMail({ from: { name, address: s.from_address }, to: { name: '', address: to.email }, ...(s.reply_to ? { replyTo: s.reply_to } : {}), subject, text, html,
        headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' } });      // no out-of-office answers
    } finally { t.close(); }
  } catch (e) {
    error = explain(e);
    logger.warn({ err: e.message, code: e.code, kind }, 'email not sent');
  }
  await query('INSERT INTO email_log(user_id, address, kind, error, reply) VALUES ($1,$2,$3,$4,$5)', [to.id ?? null, to.email, kind, error?.code ?? null, error?.said ?? null]);
  return error;
}

// For the pages: how the last attempts went. One wrong address is no failure of the sending.
export async function mailState() {
  const row = (await query(`SELECT max(at) FILTER (WHERE error IS NULL) AS last_ok_at, max(at) FILTER (WHERE error <> 'mail_recipient') AS last_error_at,
    (array_agg(error ORDER BY id DESC) FILTER (WHERE error <> 'mail_recipient'))[1] AS last_error FROM email_log`)).rows[0];
  return { ...row, failing: !!row.last_error_at && row.last_error_at > (row.last_ok_at ?? 0) };
}
