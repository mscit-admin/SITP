// /api/projects/:projectId/working-days: the days of one project, and of its members (see services/calendar.js). Who sees tasks
// sees them, who manages the project changes them. Nothing is stored in the tasks: everything counted from them follows at once.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { loadCalendars } from '../services/calendar.js';
import { audit } from '../services/logs.js';
import { bad, bool, conflict, idParam, notFound, parse, requiredDate } from '../utils/http.js';
import { daysIn, name, weekend } from './calendar.js';

const r = Router();
const LOCK = 7203040;
// One change of these at a time in a project: there may be no row yet that could be locked.
const change = (req, fn) => projectTx(req, async db => { await db.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK, req.scope.projectId]); return fn(db); });
const week = { weekend: (v, f) => (v === null ? null : weekend(v, f)) };
const record = (db, req, action, entity, label, x) => audit(db, req, { projectId: req.scope.projectId, action, entity, label, ...x });

// weekend: the project's own weekly days off, null: the organisation's. holiday_*: what a worked day is for the organisation
r.get('/working-days', need('task.view'), async (req, res) => {
  const p = [req.scope.projectId];
  res.json({
    organisation: (await query('SELECT weekend FROM calendar')).rows[0].weekend,
    weekend: (await query('SELECT weekend FROM project_weeks WHERE project_id = $1', p)).rows[0]?.weekend ?? null,
    days: (await query(`SELECT d.day, d.works, d.name_ar, d.name_en, h.name_ar AS holiday_ar, h.name_en AS holiday_en FROM project_days d LEFT JOIN holidays h ON d.works AND h.day = d.day
      WHERE d.project_id = $1 ORDER BY d.day`, p)).rows,
  });
});

r.put('/working-days', need('project.manage'), async (req, res) => {
  const f = parse(req.body, week, { required: ['weekend'] }), p = req.scope.projectId;
  await change(req, async db => {
    const old = (await db.query('SELECT weekend FROM project_weeks WHERE project_id = $1', [p])).rows[0]?.weekend ?? null;
    if (JSON.stringify(old) === JSON.stringify(f.weekend)) return;
    if (f.weekend) await db.query('INSERT INTO project_weeks(project_id, weekend) VALUES ($1, $2) ON CONFLICT (project_id) DO UPDATE SET weekend = EXCLUDED.weekend', [p, f.weekend]);
    else await db.query('DELETE FROM project_weeks WHERE project_id = $1', [p]);
    await record(db, req, 'update', 'calendar', req.scope.project.name_ar, { before: { weekend: old }, after: f });
  });
  res.json({ ok: true });
});

// An exception may last several days, like a holiday. A day off has a name in both languages, a worked day has none.
r.post('/working-days/days', need('project.manage'), async (req, res) => {
  const { works, from, to, name_ar = null, name_en = null } = parse(req.body, { works: bool, from: requiredDate, to: requiredDate, name_ar: name, name_en: name }, { required: ['works', 'from', 'to'] });
  for (const [field, v] of Object.entries({ name_ar, name_en })) if (works !== (v === null)) throw works ? bad('invalid_field', { field }) : bad('field_required', { field });
  const days = daysIn(from, to), p = req.scope.projectId;
  await change(req, async db => {
    if (works && days.every((await loadCalendars(db, [p])).of(p).isWorking)) throw conflict('already_working');
    const added = (await db.query('INSERT INTO project_days(project_id, day, works, name_ar, name_en) SELECT $1, unnest($2::date[]), $3, $4, $5 ON CONFLICT DO NOTHING', [p, days, works, name_ar, name_en])).rowCount;
    if (added !== days.length) throw conflict('day_exists');
    await record(db, req, 'create', works ? 'worked_day' : 'day_off', name_ar ?? from, { after: { from, to } });
  });
  res.status(201).json({ ok: true });
});
r.delete('/working-days/days/:day', need('project.manage'), async (req, res) => {
  const day = requiredDate(req.params.day, 'day');
  await change(req, async db => {
    const d = (await db.query('DELETE FROM project_days WHERE project_id = $1 AND day = $2 RETURNING works, name_ar', [req.scope.projectId, day])).rows[0];
    if (!d) throw notFound();
    await record(db, req, 'remove', d.works ? 'worked_day' : 'day_off', d.name_ar ?? day, { before: { day } });
  });
  res.json({ ok: true });
});

// The agreement with one person; null ends it. Only managers and members have tasks that it could count for.
r.put('/members/:userId/working-days', need('project.manage'), async (req, res) => {
  const userId = idParam(req.params.userId), f = parse(req.body, week, { required: ['weekend'] }), p = req.scope.projectId;
  await change(req, async db => {
    const m = (await db.query('SELECT m.role, m.weekend, u.username FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 AND m.user_id = $2 FOR NO KEY UPDATE OF m', [p, userId])).rows[0];
    if (!m) throw notFound('member_not_found');
    if (f.weekend && !['manager', 'member'].includes(m.role)) throw conflict('agreed_not_worker');
    if (JSON.stringify(m.weekend) === JSON.stringify(f.weekend)) return;
    await db.query('UPDATE project_members SET weekend = $3 WHERE project_id = $1 AND user_id = $2', [p, userId, f.weekend]);
    await record(db, req, 'update', 'member', m.username, { entityId: userId, before: { agreed_weekend: m.weekend }, after: { agreed_weekend: f.weekend } });
  });
  res.json({ ok: true });
});

export default r;
