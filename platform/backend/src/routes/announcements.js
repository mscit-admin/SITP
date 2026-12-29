// /api/announcements — messages shown to everyone who is signed in; written by system administrators.
// Times are the wall clock of the organisation in requests, in the administrators' list and in the audit.
import { Router } from 'express';
import { config } from '../config.js';
import { tx } from '../db/pool.js';
import { requireAdmin } from '../middleware/auth.js';
import { allAnnouncements, currentAnnouncements, fromWall, toWall } from '../services/announcements.js';
import { audit, diff } from '../services/logs.js';
import { bad, bool, idParam, notFound, oneOf, parse, requiredDate, text } from '../utils/http.js';

const r = Router();

r.get('/', async (req, res) => res.json({ announcements: await currentAnnouncements() }));
r.get('/all', requireAdmin, async (req, res) => res.json({ time_zone: config.timeZone, announcements: await allAnnouncements() }));

const wall = (v, f) => {
  if (v === null || v === '') return null;
  const m = typeof v === 'string' && /^(.{10})T([01]\d|2[0-3]):[0-5]\d$/.exec(v);
  if (!m) throw bad('invalid_field', { field: f });
  requiredDate(m[1], f);
  return v;
};
const SPEC = { text_ar: text(500, { required: true }), text_en: text(500), kind: oneOf(['info', 'warning']), starts_at: wall, ends_at: wall };
const TIMES = ['starts_at', 'ends_at'];
const walls = a => ({ ...a, starts_at: toWall(a.starts_at), ends_at: toWall(a.ends_at) });
const short = s => (s.length > 80 ? s.slice(0, 79) + '…' : s);
// as the audit shows it: the times with their zone
const shown = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, TIMES.includes(k) && v ? `${v.replace('T', ' ')} (${config.timeZone})` : v]));
const instants = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, TIMES.includes(k) && v ? fromWall(v) : v]));
const checkTimes = (starts, ends, now, mustBeAhead) => {
  if (ends && ends <= starts) throw bad('announcement_end_before_start');
  if (ends && mustBeAhead && ends <= now) throw bad('announcement_end_past');
};

// An empty start means now.
r.post('/', requireAdmin, async (req, res) => {
  const f = parse(req.body, SPEC, { required: ['text_ar'] });
  const id = await tx(async db => {
    const { now } = (await db.query('SELECT now()')).rows[0], a = { text_en: '', kind: 'info', ends_at: null, ...instants(f) };
    a.starts_at ??= now;
    checkTimes(a.starts_at, a.ends_at, now, true);
    const row = (await db.query(`INSERT INTO announcements(text_ar, text_en, kind, starts_at, ends_at, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [a.text_ar, a.text_en, a.kind, a.starts_at, a.ends_at, req.user.id])).rows[0];
    await audit(db, req, { action: 'create', entity: 'announcement', entityId: row.id, label: short(a.text_ar),
      after: shown(walls(a)) });
    return row.id;
  });
  res.status(201).json({ id });
});

const lock = async (db, id) => {
  const a = (await db.query('SELECT *, now() AS now FROM announcements WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!a) throw notFound();
  return a;
};
r.patch('/:id', requireAdmin, async (req, res) => {
  const id = idParam(req.params.id), f = parse(req.body, { ...SPEC, is_active: bool });
  await tx(async db => {
    const a = await lock(db, id);
    if (f.starts_at === null) f.starts_at = toWall(a.now);
    // compared by the minute, as entered: an untouched time keeps its seconds
    const change = diff(walls(a), f);
    if (!change) return;
    const set = instants(change.after), next = { ...a, ...set };
    checkTimes(next.starts_at, next.ends_at, a.now, next.is_active && ('ends_at' in set || 'is_active' in set));
    const cols = Object.keys(set);
    await db.query(`UPDATE announcements SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...Object.values(set)]);
    await audit(db, req, { action: 'update', entity: 'announcement', entityId: id, label: short(next.text_ar), before: shown(change.before), after: shown(change.after) });
  });
  res.json({ ok: true });
});

// Ends it now. One that has started also gets its real end time; one already ended is left as it is.
r.post('/:id/end', requireAdmin, async (req, res) => {
  const id = idParam(req.params.id);
  await tx(async db => {
    const a = await lock(db, id);
    if (!a.is_active || (a.ends_at && a.ends_at <= a.now)) return;
    const next = (await db.query(`UPDATE announcements SET is_active = false, ends_at = CASE WHEN starts_at < now() THEN now() ELSE ends_at END
      WHERE id = $1 RETURNING is_active, ends_at`, [id])).rows[0];
    const { before, after } = diff(walls(a), walls({ ...next, starts_at: a.starts_at }));
    await audit(db, req, { action: 'end', entity: 'announcement', entityId: id, label: short(a.text_ar), before: shown(before), after: shown(after) });
  });
  res.json({ ok: true });
});

r.delete('/:id', requireAdmin, async (req, res) => {
  const id = idParam(req.params.id);
  await tx(async db => {
    const a = await lock(db, id);
    await db.query('DELETE FROM announcements WHERE id = $1', [id]);
    const { text_ar, text_en, kind, starts_at, ends_at } = walls(a);
    await audit(db, req, { action: 'delete', entity: 'announcement', entityId: id, label: short(text_ar), before: shown({ text_ar, text_en, kind, starts_at, ends_at }) });
  });
  res.json({ ok: true });
});

export default r;
