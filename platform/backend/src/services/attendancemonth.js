// What the pages and the Excel file say of a month or of today. Days and times are those of the organisation.
import { toWall } from './announcements.js';
import { DECIDES, FOLLOWED, attendance, lateAfter } from './attendance.js';
import { addDays, today } from './calendar.js';
import { TYPES } from './leave.js';
import { calendarsOfPeople } from './peoplecal.js';
import { workbook } from './xlsx.js';

const minutes = (a, b) => Math.round((b - a) / 60_000);
const byUser = rows => Map.groupBy(rows, r => r.user_id);
export const monthDays = m => {
  const out = [];
  for (let d = `${m}-01`; d.startsWith(m); d = addDays(d, 1)) out.push(d);
  return out;
};
const wallMinutes = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
// Minutes after the start of the day when it was more than the grace, else null. Only on a day on which the person was expected at a time.
const lateness = (plan, p) => (plan?.starts && p && toWall(p.started_at).slice(11) > lateAfter(plan.starts, plan.grace) ? wallMinutes(toWall(p.started_at).slice(11)) - wallMinutes(plan.starts) : null);
const shown = p => ({ id: p.id, start: toWall(p.started_at), end: toWall(p.ended_at), confirmed: p.confirmed, minutes: p.ended_at && minutes(p.started_at, p.ended_at) });

// The people somebody decides for: those followed now, and for a month also those with something in it.
export const teamOf = async (db, user, { from = null, to = null } = {}) => (await db.query(`SELECT u.id, u.full_name, u.job_title, u.annual_leave_days, u.manager_id FROM users u
  WHERE ${DECIDES('u', '$1::int', '$2')} AND ((u.is_active AND ${FOLLOWED('u')}) OR EXISTS (SELECT 1 FROM presences p WHERE p.user_id = u.id AND p.day BETWEEN $3 AND $4)) ORDER BY u.full_name, u.id`, [user.id, user.is_system_admin, from, to])).rows;

// → user id → { days: [...], totals }
export async function monthsOf(db, ids, month) {
  const list = monthDays(month), from = list[0], to = list.at(-1), day = today(), cals = await calendarsOfPeople(db, ids);
  const read = async sql => byUser((await db.query(sql, [ids, from, to])).rows);
  const presences = await read('SELECT * FROM presences WHERE user_id = ANY($1) AND day BETWEEN $2 AND $3 ORDER BY started_at');
  const changes = Map.groupBy((await db.query(`SELECT c.*, p.user_id, p.day, u.full_name AS by FROM presence_changes c JOIN presences p ON p.id = c.presence_id JOIN users u ON u.id = c.changed_by
    WHERE p.user_id = ANY($1) AND p.day BETWEEN $2 AND $3 ORDER BY c.id`, [ids, from, to])).rows, c => `${c.user_id}/${c.day}`);
  const plans = await read('SELECT * FROM attendance_days WHERE user_id = ANY($1) AND day BETWEEN $2 AND $3'), notes = await read('SELECT * FROM attendance_notes WHERE user_id = ANY($1) AND day BETWEEN $2 AND $3');
  const leaves = await read(`SELECT id, user_id, type, first_day, last_day FROM leave_requests WHERE user_id = ANY($1) AND status = 'approved' AND first_day <= $3 AND last_day >= $2`);
  return new Map(ids.map(id => {
    const cal = cals.get(id), mine = Map.groupBy(presences.get(id) ?? [], p => p.day), plan = new Map((plans.get(id) ?? []).map(x => [x.day, x])), note = new Map((notes.get(id) ?? []).map(x => [x.day, x.note]));
    const totals = { present: 0, minutes: 0, unconfirmed: 0, unconfirmed_minutes: 0, late: 0, absent: 0, leave: Object.fromEntries(TYPES.map(k => [k, 0])) };
    const days = list.map(d => {
      const all = mine.get(d) ?? [], there = all.filter(p => !p.voided), working = cal.isWorking(d), off = (leaves.get(id) ?? []).find(l => l.first_day <= d && l.last_day >= d), leave = off && working ? off.type : null;
      const late = working && !leave ? lateness(plan.get(d), there[0]) : null, absent = working && d < day && plan.has(d) && !there.length && !leave;
      const closed = there.filter(p => p.ended_at), sum = ok => closed.filter(p => p.confirmed === ok).reduce((n, p) => n + minutes(p.started_at, p.ended_at), 0), x = { minutes: sum(true), unconfirmed_minutes: sum(false) };
      if (leave) totals.leave[leave]++;
      if (there.length || (leave === 'mission' && d <= day)) totals.present++;
      if (late !== null) totals.late++;
      if (absent) totals.absent++;
      totals.minutes += x.minutes; totals.unconfirmed_minutes += x.unconfirmed_minutes; totals.unconfirmed += closed.filter(p => !p.confirmed).length;
      return { day: d, working, state: leave ? 'leave' : there.length ? 'present' : absent ? 'absent' : !working ? 'off' : d > day ? 'future' : 'none', leave, late, ...x, note: note.get(d) ?? null, presences: there.map(shown),
        changes: (changes.get(`${id}/${d}`) ?? []).map(c => ({ at: c.at, by: c.by, reason: c.reason, before: c.before, after: c.after })) };
    });
    return [id, { days, totals }];
  }));
}

// Everybody of the team now. state: present | left | leave | off | waiting (not here yet)
export async function todayOf(db, team, at = new Date()) {
  const s = await attendance(), now = toWall(at), day = now.slice(0, 10), ids = team.map(u => u.id), cals = await calendarsOfPeople(db, ids);
  const read = async sql => byUser((await db.query(sql, [ids, day])).rows);
  const presences = await read('SELECT * FROM presences WHERE user_id = ANY($1) AND NOT voided AND (day = $2 OR ended_at IS NULL) ORDER BY started_at');
  const plans = await read('SELECT * FROM attendance_days WHERE user_id = ANY($1) AND day = $2'), leaves = await read(`SELECT user_id, type, last_day FROM leave_requests WHERE user_id = ANY($1) AND status = 'approved' AND first_day <= $2 AND last_day >= $2`), notes = await read('SELECT user_id, note FROM attendance_notes WHERE user_id = ANY($1) AND day = $2');
  return team.map(u => {
    const list = presences.get(u.id) ?? [], first = list.find(p => p.day === day), open = list.find(p => !p.ended_at), leave = leaves.get(u.id)?.[0] ?? null, plan = plans.get(u.id)?.[0], working = cals.get(u.id).isWorking(day);
    const state = open ? 'present' : leave && working ? 'leave' : list.length ? 'left' : !working ? 'off' : 'waiting', end = list.at(-1);
    const late = !working || leave ? null : first ? lateness(plan, first) : plan?.starts && now.slice(11) > lateAfter(plan.starts, plan.grace) ? wallMinutes(now.slice(11)) - wallMinutes(plan.starts) : null;
    return { id: u.id, full_name: u.full_name, job_title: u.job_title, state, late, leave: leave && { type: leave.type, until: leave.last_day }, arrived: toWall((first ?? open)?.started_at ?? null), left: state === 'left' ? toWall(end.ended_at) : null, confirmed: state !== 'left' || end.confirmed, note: notes.get(u.id)?.[0].note ?? null, ends: s.day_end };
  });
}

// ---- Excel ----
const TEXT = {
  ar: {
    summary: 'الملخص', days: 'الأيام', name: 'الاسم', job: 'المسمى الوظيفي', present: 'أيام الحضور', hours: 'ساعات مؤكدة', unconfirmed: 'ساعات غير مؤكدة', late: 'أيام التأخر', absent: 'غياب بلا إجازة', day: 'اليوم', state: 'الحالة', start: 'الحضور', end: 'الانصراف', late_min: 'دقائق التأخر', leave: 'الإجازة', note: 'ملاحظة الموظف',
    fixed: 'صُحّح', yes: 'نعم', s: { present: 'حاضر', leave: 'إجازة', absent: 'غائب', off: 'عطلة', none: '', future: '' }, t: { annual: 'إجازة سنوية', sick: 'إجازة مرضية', emergency: 'إجازة طارئة', unpaid: 'إجازة بلا راتب', mission: 'مهمة عمل', other: 'إجازة أخرى' },
  },
  en: {
    summary: 'Summary', days: 'Days', name: 'Name', job: 'Job title', present: 'Days present', hours: 'Confirmed hours', unconfirmed: 'Hours not confirmed', late: 'Late days', absent: 'Absent without leave', day: 'Day', state: 'State', start: 'Arrival', end: 'Departure', late_min: 'Minutes late', leave: 'Leave', note: 'Note of the person',
    fixed: 'Corrected', yes: 'Yes', s: { present: 'Present', leave: 'On leave', absent: 'Absent', off: 'Day off', none: '', future: '' }, t: { annual: 'Annual leave', sick: 'Sick leave', emergency: 'Emergency leave', unpaid: 'Unpaid leave', mission: 'Work mission', other: 'Other leave' },
  },
};
export const texts = TEXT;
const hours = n => (n ? Math.round(n / 6) / 10 : null), COLOUR = { absent: 'bad', present: 'good', leave: 'warn' };
export function monthXlsx(team, months, lang) {
  const T = TEXT[lang], text = width => ({ width }), num = (kind, width = 14) => ({ kind, width }), table = (name, cols, rows) => ({ name, columns: cols.map(c => c[1]), head: cols.map(c => c[0]), rows });
  const clock = (p, day) => (p ? (p.slice(0, 10) === day ? p.slice(11) : p.replace('T', ' ')) : '');
  return workbook([
    table(T.summary, [[T.name, text(30)], [T.job, text(24)], [T.present, num('int')], [T.hours, num('num', 16)], [T.unconfirmed, num('num', 20)], [T.late, num('int')], [T.absent, num('int', 20)], ...TYPES.map(k => [T.t[k], num('int', 16)])],
      team.map(u => { const t = months.get(u.id).totals; return [u.full_name, u.job_title, t.present, hours(t.minutes), hours(t.unconfirmed_minutes), t.late || null, t.absent ? { v: t.absent, k: 'bad' } : null, ...TYPES.map(k => t.leave[k] || null)]; })),
    table(T.days, [[T.name, text(30)], [T.day, num('date')], [T.state, text(14)], [T.start, text(16)], [T.end, text(18)], [T.hours, num('num', 16)], [T.unconfirmed, num('num', 20)], [T.late_min, num('int')], [T.leave, text(18)], [T.fixed, text(10)], [T.note, text(44)]],
      team.flatMap(u => months.get(u.id).days.filter(d => d.presences.length || d.note || d.changes.length || ['leave', 'absent'].includes(d.state)).map(d => [u.full_name, d.day, { v: T.s[d.state], k: COLOUR[d.state] ?? 'text' },
        d.presences.map(p => clock(p.start, d.day)).join('\n'), d.presences.map(p => clock(p.end, d.day)).join('\n'), hours(d.minutes), hours(d.unconfirmed_minutes), d.late, d.leave && T.t[d.leave], d.changes.length ? T.yes : null, d.note]))),
  ], { rtl: lang === 'ar' });
}
