// /api/attendance: everybody's own presence and leave; the team for a direct manager and system administrators; the settings
// for system administrators. Who may decide for whom: DECIDES in services/attendance.js, and nowhere else.
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { requireAdmin } from '../middleware/auth.js';
import { toWall } from '../services/announcements.js';
import { DECIDES, DEFAULTS, FOLLOWED, KEY, attendance, backNow, correct, forgetSeen, leaveNow, partOf, personFor, settingsChanged, stopFollowing } from '../services/attendance.js';
import { monthDays, monthXlsx, monthsOf, teamOf, todayOf } from '../services/attendancemonth.js';
import { today } from '../services/calendar.js';
import { TYPES, balances, decide, leaveOf, preview, saveLeave, waitingFor, withdraw } from '../services/leave.js';
import { audit } from '../services/logs.js';
import { calendarsOfPeople } from '../services/peoplecal.js';
import { policy } from '../services/policy.js';
import { saveSettings } from '../services/settings.js';
import { bad, bool, conflict, forbidden, idParam, integer, notFound, oneOf, parse, requiredDate, text } from '../utils/http.js';

const r = Router(), db = { query };
const monthOf = req => {
  const m = req.query.month ?? today().slice(0, 7);
  if (typeof m !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(m)) throw bad('invalid_field', { field: 'month' });
  return m;
};

// ---- settings ----
const settings = Router();
settings.use(requireAdmin);
const clock = (v, f) => { if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad('invalid_field', { field: f }); return v; };
settings.get('/', async (req, res) => {
  const { session_hours, idle_minutes } = await policy();
  res.json({ settings: await attendance(), sessions: { session_hours, idle_minutes },
    people: (await query(`SELECT u.id, u.username, u.full_name, u.job_title, u.department, u.is_system_admin, u.followed AS chosen, ${FOLLOWED('u')} AS followed, m.full_name AS manager
      FROM users u LEFT JOIN users m ON m.id = u.manager_id AND m.is_active WHERE u.is_active ORDER BY u.full_name, u.id`)).rows });
});
settings.patch('/', async (req, res) => {
  const f = parse(req.body, { enabled: bool, by_sign_in: bool, day_start: clock, day_end: clock, grace: integer(0, 240), annual_days: integer(0, 366) });
  const before = await attendance(), after = { ...before, ...f }, day = today();
  if (after.day_end <= after.day_start) throw bad('day_end_before_start');
  await saveSettings(req, KEY, DEFAULTS, { ...f, ...(f.enabled && !before.enabled ? { since: day } : {}) }, { inTx: c => settingsChanged(c, before, after, day) });
  forgetSeen();
  res.json({ ok: true });
});
// followed: true | false, or null for the rule
settings.patch('/people/:id', async (req, res) => {
  const userId = idParam(req.params.id), { followed } = parse(req.body, { followed: (v, f) => (v === null ? null : bool(v, f)) }, { required: ['followed'] });
  await tx(async c => {
    const u = (await c.query('SELECT username, followed FROM users WHERE id = $1 FOR UPDATE', [userId])).rows[0];
    if (!u) throw notFound('user_not_found');
    if (u.followed === followed) return;
    const now = (await c.query(`UPDATE users u SET followed = $2 WHERE id = $1 RETURNING ${FOLLOWED('u')} AS followed`, [userId, followed])).rows[0].followed;
    if (!now) { await stopFollowing(c, userId); await c.query('DELETE FROM attendance_days WHERE user_id = $1 AND day = $2', [userId, today()]); }
    await audit(c, req, { action: 'update', entity: 'user', entityId: userId, label: u.username, before: { followed: u.followed }, after: { followed } });
  });
  forgetSeen();
  res.json({ ok: true });
});
r.use('/settings', settings);

// ---- everything else only while it is on ----
r.use(async (req, res, next) => {
  req.part = await partOf(req.user);
  if (!req.part) throw conflict('attendance_off');
  next();
});
const now = async userId => {
  const list = (await query('SELECT started_at, ended_at, day FROM presences WHERE user_id = $1 AND NOT voided AND (day = $2 OR ended_at IS NULL) ORDER BY started_at', [userId, today()])).rows;
  return { present: list.some(p => !p.ended_at), since: toWall(list.find(p => !p.ended_at)?.started_at ?? null), arrived: toWall(list[0]?.started_at ?? null), left: toWall(list.at(-1)?.ended_at ?? null) };
};
r.get('/now', async (req, res) => res.json({ ...req.part, ...(req.part.mine ? await now(req.user.id) : {}) }));
const followed = (req, res, next) => { if (!req.part.mine) throw conflict('attendance_not_followed'); next(); };
r.post('/out', followed, async (req, res) => { await leaveNow(req.user.id); res.json(await now(req.user.id)); });
r.post('/in', followed, async (req, res) => { await backNow(req.user.id); res.json(await now(req.user.id)); });

const me = async id => (await query('SELECT u.id, u.full_name, u.annual_leave_days, m.full_name AS manager FROM users u LEFT JOIN users m ON m.id = u.manager_id AND m.is_active WHERE u.id = $1', [id])).rows[0];
const sheetOf = async (u, month, own = false) => ({ month, today: today(), ...(await monthsOf(db, [u.id], month)).get(u.id), balance: (await balances(db, [u], Number(month.slice(0, 4)), await calendarsOfPeople(db, [u.id]))).get(u.id), requests: await leaveOf(db, u.id, own) });
// all of one's own records, also of somebody who is no longer followed
r.get('/mine', async (req, res) => {
  const u = await me(req.user.id), { by_sign_in, day_start, day_end, grace } = await attendance();
  res.json({ ...await sheetOf(u, monthOf(req), true), now: await now(u.id), followed: req.part.mine, manager: u.manager, rules: { by_sign_in, day_start, day_end, grace } });
});
r.put('/notes/:day', followed, async (req, res) => {
  const day = requiredDate(req.params.day, 'day'), { note } = parse(req.body, { note: text(500) }, { required: ['note'] });
  if (day > today()) throw bad('note_in_future');
  await tx(async c => {
    if (note) await c.query('INSERT INTO attendance_notes(user_id, day, note) VALUES ($1,$2,$3) ON CONFLICT (user_id, day) DO UPDATE SET note = EXCLUDED.note, at = now()', [req.user.id, day, note]);
    else await c.query('DELETE FROM attendance_notes WHERE user_id = $1 AND day = $2', [req.user.id, day]);
    await audit(c, req, { action: 'update', entity: 'attendance_note', label: req.user.username, after: { day, note } });
  });
  res.json({ ok: true });
});

// ---- leave ----
const LEAVE = { type: oneOf(TYPES), first_day: requiredDate, last_day: requiredDate, reason: text(1000), send: bool };
r.get('/leave/preview', async (req, res) => res.json(await preview(db, req.user, parse(req.query, { first_day: requiredDate, last_day: requiredDate }, { required: ['first_day', 'last_day'] }))));
r.post('/leave', async (req, res) => res.status(201).json(await saveLeave(req, null, parse(req.body, LEAVE, { required: ['type', 'first_day', 'last_day'] }))));
r.patch('/leave/:id', async (req, res) => res.json(await saveLeave(req, idParam(req.params.id), parse(req.body, LEAVE))));
r.post('/leave/:id/withdraw', async (req, res) => { await withdraw(req, idParam(req.params.id)); res.json({ ok: true }); });
const why = req => parse(req.body, { reason: text(1000, { required: true }) }, { required: ['reason'] }).reason;
r.post('/leave/:id/approve', async (req, res) => { await decide(req, idParam(req.params.id), 'approved'); res.json({ ok: true }); });
r.post('/leave/:id/reject', async (req, res) => { const id = idParam(req.params.id); await decide(req, id, 'rejected', why(req)); res.json({ ok: true }); });
r.post('/leave/:id/cancel', async (req, res) => { const id = idParam(req.params.id); await decide(req, id, 'cancelled', why(req)); res.json({ ok: true }); });

// ---- those who decide ----
const team = Router();
team.use((req, res, next) => { if (!req.part.team) throw forbidden(); next(); });
team.get('/today', async (req, res) => res.json({ today: today(), people: await todayOf(db, await teamOf(db, req.user)), waiting: await waitingFor(db, req.user) }));
const range = month => { const d = monthDays(month); return { from: d[0], to: d.at(-1) }; };
const monthTeam = async req => {
  const month = monthOf(req), people = await teamOf(db, req.user, range(month));
  return { month, people, months: await monthsOf(db, people.map(u => u.id), month) };
};
team.get('/month', async (req, res) => {
  const { month, people, months } = await monthTeam(req);
  res.json({ month, people: people.map(u => ({ id: u.id, full_name: u.full_name, job_title: u.job_title, ...months.get(u.id).totals })) });
});
team.get('/month.xlsx', async (req, res) => {
  const { month, people, months } = await monthTeam(req), lang = req.query.lang === 'en' ? 'en' : 'ar', file = monthXlsx(people, months, lang);
  await tx(c => audit(c, req, { action: 'export', entity: 'attendance', label: month, after: { rows: people.length } }));
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="attendance-${month}.xlsx"`, 'X-Content-Type-Options': 'nosniff' });
  res.send(file);
});
// The leave of a month: what is approved or waits, and the days off of each person
team.get('/leave', async (req, res) => {
  const month = monthOf(req), { from, to } = range(month), people = await teamOf(db, req.user), cals = await calendarsOfPeople(db, people.map(u => u.id));
  const rows = (await query(`SELECT l.id, l.user_id, l.type, l.first_day, l.last_day, l.status FROM leave_requests l JOIN users u ON u.id = l.user_id
    WHERE ${DECIDES('u', '$1::int', '$2')} AND l.status IN ('asked', 'approved') AND l.first_day <= $4 AND l.last_day >= $3 ORDER BY l.first_day, l.id`, [req.user.id, req.user.is_system_admin, from, to])).rows;
  res.json({ month, today: today(), days: monthDays(month), people: people.map(u => ({ id: u.id, full_name: u.full_name, off: monthDays(month).filter(d => !cals.get(u.id).isWorking(d)), leave: rows.filter(l => l.user_id === u.id) })) });
});
team.get('/people/:id', async (req, res) => {
  const u = await personFor(req, idParam(req.params.id));
  res.json({ person: { id: u.id, full_name: u.full_name, followed: u.followed }, ...await sheetOf(u, monthOf(req)) });
});
const wall = (v, f) => { if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad('invalid_field', { field: f }); requiredDate(v.slice(0, 10), f); return v; };
const TIMES = { start: wall, end: (v, f) => (v === null ? null : wall(v, f)), reason: text(500, { required: true }) };
team.post('/people/:id/presences', async (req, res) => res.status(201).json(await correct(req, { userId: idParam(req.params.id), ...parse(req.body, TIMES, { required: ['start', 'end', 'reason'] }) })));
team.patch('/presences/:id', async (req, res) => res.json(await correct(req, { id: idParam(req.params.id), ...parse(req.body, TIMES, { required: ['start', 'end', 'reason'] }) })));
team.post('/presences/:id/remove', async (req, res) => res.json(await correct(req, { id: idParam(req.params.id), remove: true, ...parse(req.body, { reason: TIMES.reason }, { required: ['reason'] }) })));
r.use('/team', team);

export default r;
