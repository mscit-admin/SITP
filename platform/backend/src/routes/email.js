// System administrators only: /api/email — the mail server and how sending goes.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAdmin } from '../middleware/auth.js';
import { authLimiter } from '../middleware/common.js';
import { publicBranding } from '../services/branding.js';
import { serialize } from '../services/lockout.js';
import { startClean, tryNow } from '../services/mail.js';
import { CONNECTION, DEFAULTS, KEY, SECURITY, assertUsable, hostName, isAddress, mailSettings, mailState, origin, sealPassword, send } from '../services/mailer.js';
import { testMail } from '../services/mailtext.js';
import { saveSettings } from '../services/settings.js';
import { HttpError, bad, bool, integer, oneOf, parse, text } from '../utils/http.js';
import { reauth } from './auth.js';

const r = Router();
r.use(requireAdmin);

const address = empty => (v, field) => {
  const a = text(200)(v, field);
  if (!(a === '' && empty) && !isAddress(a)) throw bad('invalid_email');
  return a;
};
const secret = (v, field) => { if (typeof v !== 'string' || v.length > 500) throw bad('invalid_field', { field }); return v; };
// smtp_password, because `password` in a request is the one of an account
const SPEC = { enabled: bool, host: hostName, port: integer(1, 65535), security: oneOf(SECURITY), username: text(200), smtp_password: secret, from_address: address(true), reply_to: address(true), base_url: origin, digest_hour: integer(0, 23) };

r.get('/', async (req, res) => {
  const { password, ...settings } = await mailSettings();
  const log = (await query(`SELECT l.id, l.at, l.address, l.kind, l.error, l.reply, u.full_name AS name FROM email_log l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 50`)).rows;
  const counts = (await query(`SELECT count(*)::int AS active, count(*) FILTER (WHERE email IS NULL)::int AS without FROM users WHERE is_active`)).rows[0];
  res.json({ settings: { ...settings, has_password: !!password }, state: await mailState(), log, users: counts });
});

r.patch('/', authLimiter, async (req, res) => {
  const { current_password, code, recovery_code, ...rest } = req.body ?? {};
  const { smtp_password, ...f } = parse(rest, SPEC);
  await serialize('email-settings', async () => {
    const before = await mailSettings();
    if (smtp_password !== undefined) f.password = sealPassword(smtp_password);
    if (f.username === '') f.password = '';
    const after = { ...before, ...f };
    // a saved password goes only to the server and the account it was entered for
    if (after.username && !('password' in f) && ['host', 'port', 'security', 'username'].some(k => after[k] !== before[k])) throw bad('field_required', { field: 'smtp_password' });
    if (after.username && after.security === 'none') throw bad('mail_needs_encryption');
    if (after.enabled) assertUsable(after);
    if (CONNECTION.some(k => after[k] !== before[k])) {
      if (!current_password) throw bad('field_required', { field: 'current_password' });
      await reauth(req, { code: true });
    }
    await saveSettings(req, KEY, DEFAULTS, f, {
      inTx: async db => { if (after.enabled && !before.enabled) await startClean(db, after); },
      forAudit: c => Object.fromEntries(Object.entries(c).map(([side, o]) => [side, 'password' in o ? { ...o, password: o.password ? '•••' : '' } : o])),
    });
    tryNow();
  });
  res.json({ ok: true });
});

// With the saved settings, also before email is turned on.
r.post('/test', authLimiter, async (req, res) => {
  const { to } = parse(req.body, { to: address(false) }, { required: ['to'] }), s = await mailSettings();
  assertUsable(s);
  const error = await send('test', { id: null, email: to }, testMail({ lang: req.user.language, brand: await publicBranding(), base: s.base_url }), s);
  if (error) throw new HttpError(422, error.code, { reply: error.reply, said: error.said });
  tryNow();
  res.json({ ok: true });
});

export default r;
