// System administrators only: /api/backups/offsite — copies of the backups on another server (mounted by routes/backups.js).
import { Router } from 'express';
import { tx } from '../db/pool.js';
import { authLimiter } from '../middleware/common.js';
import { DEFAULTS, KEY, LIMITS, backupSettings } from '../services/backup.js';
import { serialize } from '../services/lockout.js';
import { audit } from '../services/logs.js';
import { copyNow, folderField, hostField, knowsHost, makeKey, publicKey, scanHost, testOffsite, trustHost, userField } from '../services/offsite.js';
import { saveSettings } from '../services/settings.js';
import { bad, bool, conflict, integer, parse } from '../utils/http.js';
import { reauth } from './auth.js';

const r = Router();
const SPEC = { offsite_enabled: bool, offsite_host: hostField, offsite_port: integer(1, 65535), offsite_username: userField, offsite_folder: folderField, offsite_keep: integer(LIMITS.offsite_keep.min, LIMITS.offsite_keep.max) };
const PLACE = ['offsite_host', 'offsite_port', 'offsite_username', 'offsite_folder'];
const confirmed = async req => { if (!req.body?.current_password) throw bad('field_required', { field: 'current_password' }); await reauth(req, { code: true }); };
const record = (req, action, entity, label) => tx(db => audit(db, req, { action, entity, label }));

r.patch('/', authLimiter, async (req, res) => {
  const { current_password, code, recovery_code, ...rest } = req.body ?? {}, f = parse(rest, SPEC);
  await serialize('backup-settings', async () => {
    const before = await backupSettings(), after = { ...before, ...f };
    if (after.offsite_enabled) for (const k of PLACE) if (!after[k]) throw bad('field_required', { field: k });
    if (PLACE.some(k => after[k] !== before[k])) await confirmed(req);
    if (after.offsite_enabled && !before.offsite_enabled) {
      if (!await publicKey()) throw conflict('offsite_no_key');
      if (!await knowsHost(after)) throw conflict('offsite_host_unknown');
    }
    if (await saveSettings(req, KEY, DEFAULTS, f)) copyNow({ fresh: true });
  });
  res.json({ ok: true });
});

// The first one is made freely; another one makes the present one useless.
r.post('/key', authLimiter, async (req, res) => {
  if (await publicKey()) await confirmed(req);
  const key = await makeKey();
  await record(req, 'create', 'offsite_key', key.split(' ')[1].slice(-12));
  res.json({ public_key: key });
});

// What is accepted is what was shown: it stays here between the two steps.
const shown = new Map();                                  // user id → { pin, fingerprint, until }
r.post('/host-key/scan', authLimiter, async (req, res) => {
  const { pin, shown: found, before } = await scanHost(await backupSettings());
  shown.set(req.user.id, { pin, fingerprint: found.fingerprint, until: Date.now() + 30 * 60_000 });
  res.json({ found, before });
});
r.post('/host-key', authLimiter, async (req, res) => {
  const o = shown.get(req.user.id), s = await backupSettings();
  if (!o || o.until < Date.now() || o.fingerprint !== req.body?.fingerprint || o.pin.host !== s.offsite_host || o.pin.port !== s.offsite_port) throw conflict('offsite_scan_expired');
  await confirmed(req);
  await trustHost(o.pin);
  shown.delete(req.user.id);
  await record(req, 'trust', 'offsite_host', `${o.pin.host} ${o.fingerprint}`);
  copyNow({ fresh: true });
  res.json({ ok: true });
});

r.post('/test', authLimiter, async (req, res) => {
  // when it is on: what failed before may work now, and what the test found wrong is noted
  try { res.json({ ok: true, ...await testOffsite(await backupSettings()) }); } finally { copyNow(); }
});

export default r;
