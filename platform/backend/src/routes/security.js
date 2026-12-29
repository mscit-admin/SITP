// System administrators only: /api/security — security policy and active sessions.
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { endOneSession, endSessions, endStaleSessions, liveSessions, requireAdmin, showSession } from '../middleware/auth.js';
import { authLimiter } from '../middleware/common.js';
import { serialize } from '../services/lockout.js';
import { audit } from '../services/logs.js';
import { DEFAULTS, KEY, LIMITS, MFA_MODES, isLooser, policy, stricterMfa } from '../services/policy.js';
import { saveSettings } from '../services/settings.js';
import { bad, idParam, integer, notFound, oneOf, parse } from '../utils/http.js';
import { reauth } from './auth.js';

const r = Router();
r.use(requireAdmin);

const SPEC = { mfa_mode: oneOf(MFA_MODES), ...Object.fromEntries(Object.entries(LIMITS).map(([k, l]) => [k, integer(l.min, l.max)])) };

r.get('/policy', async (req, res) => {
  const n = (await query(`SELECT count(*)::int AS everyone, count(*) FILTER (WHERE is_system_admin)::int AS admins
    FROM users WHERE is_active AND NOT totp_enabled`)).rows[0];
  res.json({ policy: await policy(), limits: LIMITS, without_2fa: n });
});

// A looser rule needs the administrator's password (and code). One change at a time, so it is compared with the current rules.
r.patch('/policy', authLimiter, async (req, res) => {
  const { current_password, code, recovery_code, ...rest } = req.body ?? {};
  const f = parse(rest, SPEC);
  await serialize('security-policy', async () => {
    const before = await policy(), after = { ...before, ...f };
    if (after.password_min_admin < after.password_min) throw bad('invalid_field', { field: 'password_min_admin' });
    if (isLooser(before, after)) {
      if (!current_password) throw bad('field_required', { field: 'current_password' });
      await reauth(req, { code: true });
    }
    let ended = 0;
    await saveSettings(req, KEY, DEFAULTS, f, {
      inTx: async db => {
        await endStaleSessions(db, before, after);
        // They enrol at the next sign-in, now. The acting administrator keeps this session, to finish the work here.
        if (stricterMfa(before, after)) {
          ended = (await db.query(`UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL AND expires_at > now() AND id <> $1
            AND user_id IN (SELECT id FROM users WHERE NOT totp_enabled AND (is_system_admin OR $2))`, [req.session.id, after.mfa_mode === 'required'])).rowCount;
        }
      },
      forAudit: c => (ended ? { ...c, after: { ...c.after, sessions_ended: ended } } : c),
    });
  });
  res.json({ ok: true });
});

r.get('/sessions', async (req, res) => {
  res.json({ sessions: (await liveSessions()).map(s => ({ ...showSession(req, s), user_id: s.user_id, username: s.username, full_name: s.full_name })) });
});

// Everybody's, except the session that asks.
r.delete('/sessions', async (req, res) => {
  res.json({ ended: await tx(async db => {
    const n = await endSessions(db, req.session.id);
    if (n) await audit(db, req, { action: 'end', entity: 'all_sessions', after: { sessions_ended: n } });
    return n;
  }) });
});
r.delete('/sessions/user/:id', async (req, res) => {
  const userId = idParam(req.params.id);
  res.json({ ended: await tx(async db => {
    const u = (await db.query('SELECT username FROM users WHERE id = $1', [userId])).rows[0];
    if (!u) throw notFound('user_not_found');
    const n = await endSessions(db, req.session.id, userId);
    if (n) await audit(db, req, { action: 'end', entity: 'user_sessions', entityId: userId, label: u.username, after: { sessions_ended: n } });
    return n;
  }) });
});
r.delete('/sessions/:ref', async (req, res) => {
  await tx(async db => {
    const s = await endOneSession(db, req, req.params.ref), { device, ip } = showSession(req, s);
    await audit(db, req, { action: 'end', entity: 'session', entityId: s.user_id, label: s.username, before: { device: device ?? '', ip } });
  });
  res.json({ ok: true });
});

export default r;
