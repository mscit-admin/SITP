// Platform-wide working calendar: everyone reads it, system administrators change it.
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { requireAdmin } from '../middleware/auth.js';
import { addDays, daysBetween } from '../services/calendar.js';
import { audit } from '../services/logs.js';
import { bad, conflict, notFound, parse, requiredDate, text } from '../utils/http.js';

const r = Router();

r.get('/', async (req, res) => res.json({
  weekend: (await query('SELECT weekend FROM calendar')).rows[0].weekend,
  holidays: (await query('SELECT day, name_ar, name_en FROM holidays ORDER BY day')).rows,
}));

const weekend = (v, f) => {
  if (!Array.isArray(v) || v.some(d => !Number.isInteger(d) || d < 0 || d > 6) || new Set(v).size > 6) throw bad('invalid_field', { field: f });
  return [...new Set(v)].sort();
};
r.put('/weekend', requireAdmin, async (req, res) => {
  const f = parse(req.body, { weekend }, { required: ['weekend'] });
  await tx(async db => {
    const old = (await db.query('SELECT weekend FROM calendar FOR UPDATE')).rows[0].weekend;
    if (String(old) === String(f.weekend)) return;
    await db.query('UPDATE calendar SET weekend = $1', [f.weekend]);
    await audit(db, req, { action: 'update', entity: 'calendar', before: { weekend: old }, after: f });
  });
  res.json({ ok: true });
});

// One holiday may last several days (from … to).
const name = text(100, { required: true });
r.post('/holidays', requireAdmin, async (req, res) => {
  const { to, ...f } = parse(req.body, { from: requiredDate, to: requiredDate, name_ar: name, name_en: name }, { required: ['from', 'to', 'name_ar', 'name_en'] });
  const n = daysBetween(f.from, to) + 1;
  if (n < 1 || n > 31) throw bad('invalid_holiday_range');
  await tx(async db => {
    const days = Array.from({ length: n }, (_, i) => addDays(f.from, i));
    const added = (await db.query(`INSERT INTO holidays(day, name_ar, name_en) SELECT unnest($1::date[]), $2, $3 ON CONFLICT DO NOTHING`, [days, f.name_ar, f.name_en])).rowCount;
    if (added !== n) throw conflict('holiday_exists');
    await audit(db, req, { action: 'create', entity: 'holiday', label: f.name_ar, after: { from: f.from, to } });
  });
  res.status(201).json({ ok: true });
});
r.delete('/holidays/:day', requireAdmin, async (req, res) => {
  const day = requiredDate(req.params.day, 'day');
  await tx(async db => {
    const h = (await db.query('DELETE FROM holidays WHERE day = $1 RETURNING name_ar', [day])).rows[0];
    if (!h) throw notFound();
    await audit(db, req, { action: 'remove', entity: 'holiday', label: h.name_ar, before: { day } });
  });
  res.json({ ok: true });
});

export default r;
