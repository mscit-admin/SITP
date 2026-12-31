// System administrators only: /api/backups — encrypted backups, their key, and going back to one.
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { Router } from 'express';
import { pipeline } from 'node:stream/promises';
import { tx } from '../db/pool.js';
import { requireAdmin } from '../middleware/auth.js';
import { authLimiter } from '../middleware/common.js';
import { copyNow, offsiteStatus } from '../services/offsite.js';
import { BackupError, DEFAULTS, KEY, LIMITS, askRestore, backupName, backupNow, backupSettings, filePath, folder, lastRestore, listBackups, newKey, noteState, openKey, readState, running, sealKey } from '../services/backup.js';
import { keyId, readInfo, readKey } from '../services/backupfile.js';
import { serialize } from '../services/lockout.js';
import { audit, logger } from '../services/logs.js';
import { saveSettings } from '../services/settings.js';
import { HttpError, bad, bool, conflict, integer, notFound, parse } from '../utils/http.js';
import { reauth } from './auth.js';
import offsite from './offsite.js';

const r = Router();
r.use(requireAdmin);
r.use(async (req, res, next) => { req.backups = await folder(); if (!req.backups && req.method !== 'GET') throw conflict('backup_not_ready'); next(); });

const confirmed = async req => { if (!req.body?.current_password) throw bad('field_required', { field: 'current_password' }); await reauth(req, { code: true }); };
const record = (req, action, entity, label) => tx(db => audit(db, req, { action, entity, label }));
const existing = async name => {
  try { const file = filePath(name); await fs.access(file); return file; } catch { throw notFound('backup_not_found'); }
};
const save = (req, f) => serialize('backup-settings', () => saveSettings(req, KEY, DEFAULTS, f, {
  forAudit: c => Object.fromEntries(Object.entries(c).map(([side, o]) => [side, o.keys ? { ...o, keys: o.keys.map(k => k.id).join(', ') } : o])) }));

r.get('/', async (req, res) => {
  const { keys, daily, hour, keep } = await backupSettings(), active = keys.at(-1);
  if (!req.backups) return res.json({ ready: false });
  const files = await listBackups(), known = new Set(keys.map(k => k.id)), { names, ...copies } = await offsiteStatus(), there = new Set(names);
  res.json({ ready: true, settings: { daily, hour, keep }, offsite: copies, limits: LIMITS, key: active ? { id: active.id, at: active.at } : null, files: files.map(({ key, ...f }) => ({ ...f, readable: known.has(key), copied: there.has(f.name) })),
    running: running(), state: await readState(), last_restore: await lastRestore() });
});
r.patch('/', async (req, res) => {
  await save(req, parse(req.body, { daily: bool, hour: integer(LIMITS.hour.min, LIMITS.hour.max), keep: integer(LIMITS.keep.min, LIMITS.keep.max) }));
  res.json({ ok: true });
});

// A new key is in use only after it was typed back from where it was saved. Until then it is in memory only.
const offered = new Map();                                // user id → { key, until }
r.post('/key', authLimiter, async (req, res) => {
  await confirmed(req);
  const key = newKey();
  offered.set(req.user.id, { key, until: Date.now() + 30 * 60_000 });
  res.json({ recovery_key: key });
});
r.post('/key/confirm', authLimiter, async (req, res) => {
  const o = offered.get(req.user.id);
  if (!o || o.until < Date.now()) throw conflict('backup_key_expired');
  if (readKey(req.body?.recovery_key) !== o.key) throw bad('backup_key_mismatch');
  offered.delete(req.user.id);
  await save(req, { keys: [...(await backupSettings()).keys, sealKey(o.key)] });
  res.json({ ok: true, id: keyId(o.key) });
});
r.post('/key/show', authLimiter, async (req, res) => {
  await confirmed(req);
  const { keys } = await backupSettings();
  if (!keys.length) throw conflict('backup_no_key');
  await record(req, 'show', 'backup_key', keys.at(-1).id);
  res.json({ keys: keys.map(k => ({ id: k.id, at: k.at, recovery_key: openKey(k) })).reverse() });
});

// Answers at once; the page follows `running`.
r.post('/', async (req, res) => {
  if (running()) throw conflict('backup_busy');
  if (!(await backupSettings()).keys.length) throw conflict('backup_no_key');
  const name = backupName('manual');
  await record(req, 'create', 'backup', name);
  backupNow('manual', name).then(() => copyNow(), () => {});   // a failure is noted by backupNow
  res.status(202).json({ name });
});
r.use('/offsite', offsite);
r.get('/:name', async (req, res) => {
  const { name } = req.params, file = await existing(name), { size } = await fs.stat(file);
  if (req.method === 'HEAD') return res.end();
  await record(req, 'download', 'backup', name);
  res.set({ 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': `attachment; filename="${name}"`, 'X-Content-Type-Options': 'nosniff' });
  try { await pipeline(createReadStream(file), res); } catch (e) { if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw e; return; }
  await noteState({ downloaded_at: new Date().toISOString() });
});
r.delete('/:name', async (req, res) => {
  const { name } = req.params, file = await existing(name);
  if (running()) throw conflict('backup_busy');
  await record(req, 'delete', 'backup', name);
  await fs.rm(file);
  res.json({ ok: true });
});

// The service ends, systemd starts it again, and the start does the work (services/backup.js, restorePending).
r.post('/:name/restore', authLimiter, async (req, res) => {
  const { name } = req.params, file = await existing(name);
  if (!process.env.INVOCATION_ID) throw conflict('restore_needs_service');
  await confirmed(req);
  if (running()) throw conflict('backup_busy');
  const { key } = await readInfo(file);
  if (!(await backupSettings()).keys.some(k => k.id === key)) throw conflict('backup_wrong_key');
  await record(req, 'restore', 'backup', name);
  await askRestore(name, req.user.username);
  logger.info({ name, user: req.user.username }, 'restart to restore a backup');
  res.on('finish', () => setTimeout(() => process.emit('pmp:restart'), 300));
  res.status(202).json({ ok: true });
});

r.use((err, req, res, next) => next(err instanceof BackupError ? new HttpError(409, err.code) : err));
export default r;
