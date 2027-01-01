// Requests for leave: draft → asked → approved | rejected, withdrawn by the person, cancelled by who decides. Days are
// counted in the working days of the person's own calendar, each time they are read.
import { query, tx } from '../db/pool.js';
import { bad, conflict, forbidden, notFound } from '../utils/http.js';
import { DECIDES, attendance, lockPerson, partOf } from './attendance.js';
import { addDays, daysBetween, today } from './calendar.js';
import { signal } from './live.js';
import { audit } from './logs.js';
import { calendarsOfPeople } from './peoplecal.js';

export const TYPES = ['annual', 'sick', 'emergency', 'unpaid', 'mission', 'other'];
const BACK = 90, AHEAD = 731, LONGEST = 366;
const later = (a, b) => (a > b ? a : b), sooner = (a, b) => (a < b ? a : b);
const inYear = (cal, r, y) => cal.count(later(r.first_day, `${y}-01-01`), sooner(r.last_day, `${y}-12-31`));
const years = r => { const a = Number(r.first_day.slice(0, 4)), b = Number(r.last_day.slice(0, 4)); return Array.from({ length: b - a + 1 }, (_, i) => a + i); };

// Annual leave of a calendar year: id → { year, allowance, used (approved), asked, remaining }. Nothing is carried over.
// except: a request that does not count, to judge it by itself.
export async function balances(db, people, year, cals) {
  const s = await attendance(), rows = (await db.query(`SELECT id, user_id, first_day, last_day, status FROM leave_requests
    WHERE user_id = ANY($1) AND type = 'annual' AND status IN ('approved', 'asked') AND first_day <= $3 AND last_day >= $2`, [people.map(p => p.id), `${year}-01-01`, `${year}-12-31`])).rows;
  return new Map(people.map(p => {
    const sum = status => rows.filter(r => r.user_id === p.id && r.status === status).reduce((n, r) => n + inYear(cals.get(p.id), r, year), 0);
    const allowance = p.annual_leave_days ?? s.annual_days, used = sum('approved');
    return [p.id, { year, allowance, used, asked: sum('asked'), remaining: allowance - used }];
  }));
}

const SELECT = `SELECT l.*, u.full_name, u.annual_leave_days, d.full_name AS decided_by_name FROM leave_requests l JOIN users u ON u.id = l.user_id LEFT JOIN users d ON d.id = l.decided_by`;
// What the page shows of them, to the person and to those who decide. over: days beyond the allowance if it is approved, by year.
async function present(db, rows) {
  const cals = await calendarsOfPeople(db, [...new Set(rows.map(r => r.user_id))]), people = [...new Map(rows.map(r => [r.user_id, { id: r.user_id, annual_leave_days: r.annual_leave_days }])).values()];
  const open = rows.filter(r => r.type === 'annual' && ['draft', 'asked'].includes(r.status)), by = new Map();
  for (const y of new Set(open.flatMap(years))) by.set(y, await balances(db, people, y, cals));
  return rows.map(r => ({ id: r.id, user_id: r.user_id, full_name: r.full_name, type: r.type, first_day: r.first_day, last_day: r.last_day, days: cals.get(r.user_id).count(r.first_day, r.last_day), reason: r.reason, status: r.status,
    asked_at: r.asked_at, decided_at: r.decided_at, decided_by: r.decided_by_name, decision_note: r.decision_note, started: r.first_day <= today(),
    over: open.includes(r) ? Math.max(0, ...years(r).map(y => inYear(cals.get(r.user_id), r, y) - Math.max(0, by.get(y).get(r.user_id).remaining))) : 0 }));
}
// A draft is nobody's business until it is sent (all: for the person).
export const leaveOf = async (db, userId, all = false) => present(db, (await db.query(`${SELECT} WHERE l.user_id = $1 AND ($2 OR l.asked_at IS NOT NULL) ORDER BY l.first_day DESC, l.id DESC LIMIT 200`, [userId, all])).rows);
export const waitingFor = async (db, user) => present(db, (await db.query(`${SELECT} WHERE l.status = 'asked' AND ${DECIDES('u', '$1::int', '$2')} ORDER BY l.asked_at, l.id`, [user.id, user.is_system_admin])).rows);
// What the form says while the days are chosen
export async function preview(db, user, f) {
  if (f.last_day < f.first_day) throw bad('leave_dates');
  if (daysBetween(f.first_day, f.last_day) >= LONGEST) throw bad('leave_too_long', { max: LONGEST });
  const u = (await db.query('SELECT id, annual_leave_days FROM users WHERE id = $1', [user.id])).rows[0], cals = await calendarsOfPeople(db, [u.id]), cal = cals.get(u.id);
  const list = [];
  for (const y of years(f)) list.push({ ...(await balances(db, [u], y, cals)).get(u.id), days: inYear(cal, f, y) });
  return { days: cal.count(f.first_day, f.last_day), years: list };
}

const visible = r => ({ leave_type: r.type, first_day: r.first_day, last_day: r.last_day });       // for the audit trail: never the reason
async function check(db, userId, r) {
  const day = today();
  if (r.last_day < r.first_day) throw bad('leave_dates');
  if (daysBetween(r.first_day, r.last_day) >= LONGEST) throw bad('leave_too_long', { max: LONGEST });
  if (r.first_day < addDays(day, -BACK)) throw bad('leave_too_old', { max: BACK });
  if (r.last_day > addDays(day, AHEAD)) throw bad('leave_too_far');
  if (!(await calendarsOfPeople(db, [userId])).get(userId).count(r.first_day, r.last_day)) throw bad('leave_no_working_day');
  if ((await db.query(`SELECT 1 FROM leave_requests WHERE user_id = $1 AND id <> $2 AND status IN ('asked', 'approved') AND first_day <= $4 AND last_day >= $3`, [userId, r.id ?? 0, r.first_day, r.last_day])).rowCount) throw conflict('leave_overlap');
}
// The direct manager hears of it, or the system administrators when there is none.
async function ask(db, req, r) {
  await check(db, req.user.id, r);
  const to = (await db.query(`SELECT id FROM users WHERE is_active AND id = (SELECT manager_id FROM users WHERE id = $1)`, [req.user.id])).rows;
  if (!to.length) to.push(...(await db.query('SELECT id FROM users WHERE is_active AND is_system_admin AND id <> $1', [req.user.id])).rows);
  if (!to.length) throw conflict('leave_nobody_decides');
  await db.query(`UPDATE leave_requests SET status = 'asked', asked_at = now() WHERE id = $1`, [r.id]);
  await tell(db, to.map(u => u.id), 'leave_asked', r.id, req.user.id);
  await audit(db, req, { action: 'request', entity: 'leave', entityId: r.id, label: req.user.username, after: visible(r) });
  return to.map(u => u.id);
}
const tell = (db, to, kind, id, actor) => db.query(`INSERT INTO notifications(user_id, kind, entity_id, actor_id) SELECT unnest($1::int[]), $2, $3::int, $4::int ON CONFLICT DO NOTHING`, [to, kind, id, actor]);

// A new one, or a changed draft (id). send: ask at once.
export async function saveLeave(req, id, { send = false, ...f }) {
  if (!(await partOf(req.user))?.mine) throw conflict('attendance_not_followed');
  let told = [];
  const saved = await tx(async db => {
    await lockPerson(db, req.user.id);
    let r;
    if (id) {
      const old = await own(db, req, id);
      if (old.status !== 'draft') throw conflict('leave_decided');
      r = { ...old, ...f };
      if (r.last_day < r.first_day) throw bad('leave_dates');
      await db.query('UPDATE leave_requests SET type = $2, first_day = $3, last_day = $4, reason = $5 WHERE id = $1', [id, r.type, r.first_day, r.last_day, r.reason]);
    } else {
      if (f.last_day < f.first_day) throw bad('leave_dates');
      r = (await db.query('INSERT INTO leave_requests(user_id, type, first_day, last_day, reason) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.user.id, f.type, f.first_day, f.last_day, f.reason ?? ''])).rows[0];
    }
    if (send) told = await ask(db, req, r);
    else await audit(db, req, { action: id ? 'update' : 'create', entity: 'leave', entityId: r.id, label: req.user.username, after: visible(r) });
    return { id: r.id };
  });
  signal(told, 'notifications');
  return saved;
}
async function own(db, req, id) {
  const r = (await db.query('SELECT * FROM leave_requests WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, req.user.id])).rows[0];
  if (!r) throw notFound();
  return r;
}
// What is approved can be taken back until the day before it begins.
export const withdraw = (req, id) => tx(async db => {
  const r = await own(db, req, id);
  if (r.status === 'approved' && r.first_day <= today()) throw conflict('leave_started');
  if (!['draft', 'asked', 'approved'].includes(r.status)) throw conflict('leave_decided');
  await db.query(`UPDATE leave_requests SET status = 'withdrawn' WHERE id = $1`, [id]);
  await audit(db, req, { action: 'withdraw', entity: 'leave', entityId: id, label: req.user.username, before: visible(r) });
});

const FROM = { approved: 'asked', rejected: 'asked', cancelled: 'approved' }, ACTION = { approved: 'approve', rejected: 'reject', cancelled: 'cancel' };
export async function decide(req, id, to, note = '') {
  const userId = await tx(async db => {
    const r = (await db.query(`SELECT l.*, u.username, ${DECIDES('u', '$2::int', '$3')} AS mine FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.id = $1 FOR UPDATE OF l`, [id, req.user.id, req.user.is_system_admin])).rows[0];
    if (r?.user_id === req.user.id) throw forbidden({ reason: 'own_request' });
    if (!r?.mine || r.status === 'draft') throw notFound();
    if (r.status !== FROM[to]) throw conflict('leave_decided');
    await db.query('UPDATE leave_requests SET status = $2, decided_at = now(), decided_by = $3, decision_note = $4 WHERE id = $1', [id, to, req.user.id, note]);
    await tell(db, [r.user_id], to === 'approved' ? 'leave_approved' : 'leave_rejected', id, req.user.id);
    await audit(db, req, { action: ACTION[to], entity: 'leave', entityId: id, label: r.username, after: { ...visible(r), ...(note ? { reason: note } : {}) } });
    return r.user_id;
  });
  signal([userId], 'notifications');
}

// ---- for the work ----
// Approved leave that is not over, of the people of a project. Leaves that touch each other are one absence.
export async function absencesIn(db, projectId) {
  if (!(await attendance()).enabled) return [];
  const rows = (await db.query(`SELECT l.user_id, u.full_name, l.first_day, l.last_day FROM leave_requests l JOIN project_members m ON m.user_id = l.user_id AND m.project_id = $1 JOIN users u ON u.id = l.user_id
    WHERE l.status = 'approved' AND l.last_day >= $2 ORDER BY l.user_id, l.first_day`, [projectId, today()])).rows, out = [];
  for (const r of rows) {
    const before = out.at(-1);
    if (before?.user_id === r.user_id && r.first_day <= addDays(before.last_day, 1)) before.last_day = later(before.last_day, r.last_day);
    else out.push(r);
  }
  return out.sort((a, b) => a.first_day.localeCompare(b.first_day) || a.user_id - b.user_id);
}
