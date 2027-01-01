// Schedule of tasks and projects, on working days only. Pure functions: the calendar and the day are arguments.
import { addDays, daysBetween } from './calendar.js';

export const AT_RISK_GAP = 20;           // points behind the expected progress before a task is "at risk"
export const SOON = 3;                   // working days left (today included) that count as "due soon"
const PACE_WINDOW = 20;                  // working days looked back for the pace
const PACE_MIN = 5;                      // fewer working days than this say nothing about the pace
const round = x => Math.round(x * 10) / 10;

// Share of a task's planned time that is over at the end of `day`, 0…1. Without a start the work is due as a whole.
function elapsed(cal, start, due, day) {
  if (day >= due) return 1;
  if (!start || day < start) return 0;
  const all = cal.count(start, due);
  return all ? cal.count(start, day) / all : 0;
}

// → { state, remaining, late, expected }
//   done | no_date | overdue | at_risk | on_track
// Overdue starts with the first working day after the due date: a task due on Thursday is not late on Friday.
export function taskSchedule(t, cal, day) {
  if (t.percent === 100) return { state: 'done', remaining: null, late: t.planned_due ? cal.count(addDays(t.planned_due, 1), t.actual_done) : 0, expected: null };
  if (!t.planned_due) return { state: 'no_date', remaining: null, late: 0, expected: null };
  const late = cal.count(addDays(t.planned_due, 1), day);
  // today's work is still ahead, so yesterday is the last day that counts
  const expected = t.planned_start ? Math.round(elapsed(cal, t.planned_start, t.planned_due, addDays(day, -1)) * 100) : null;
  const remaining = cal.count(day, t.planned_due);
  const risk = expected === null ? remaining <= SOON : expected - t.percent >= AT_RISK_GAP;
  return { state: late ? 'overdue' : risk ? 'at_risk' : 'on_track', remaining, late, expected };
}

// done | overdue | due_soon | upcoming
export function milestoneSchedule(m, cal, day) {
  const late = cal.count(addDays(m.due_date, 1), m.done_date ?? day), remaining = cal.count(day, m.due_date);
  return { state: m.done_date ? 'done' : late ? 'overdue' : remaining <= SOON ? 'due_soon' : 'upcoming', remaining, late };
}

// Weight of each task in the project's percentage; the shares add up to 1 (same rules as services/progress.js).
export function shares(groups, tasks) {
  const byComp = Map.groupBy(tasks, t => t.component_id), out = new Map();
  const total = xs => xs.reduce((a, x) => a + x.weight, 0);
  const live = groups.filter(g => !g.archived_at && g.pct !== null && g.weight > 0), inProject = total(live);
  for (const g of live) {
    const comps = g.components.filter(c => !c.archived_at && c.pct !== null && c.weight > 0), inGroup = total(comps);
    for (const c of comps) {
      const ts = byComp.get(c.id) ?? [], inComp = total(ts);
      for (const t of ts) out.set(t.id, (g.weight / inProject) * (c.weight / inGroup) * (t.weight / inComp));
    }
  }
  return out;
}

// project: { start_date, due_date }; tree: { pct, groups }; tasks: live tasks; snapshots: [{ day, pct }] oldest first.
// cal: of the project; calOf(task): of each task, where the share planned of it until a day is counted.
// A missing date of a task is taken from the project; without any due date the task is left out. Tasks without a due
// date of their own are counted in `undated`.
export function projectSchedule({ project, tree, tasks, snapshots, cal, calOf = () => cal, day, curve: withCurve = true }) {
  const share = shares(tree.groups, tasks);
  const plan = [];
  let undated = 0;
  for (const t of tasks) {
    const due = t.planned_due ?? project.due_date;
    if (!t.planned_due) undated++;
    if (due && share.get(t.id)) plan.push({ start: t.planned_start ?? (project.start_date <= due ? project.start_date : null), due, share: share.get(t.id), cal: calOf(t) });
  }
  const planned = d => round(plan.reduce((a, p) => a + p.share * elapsed(p.cal, p.start, p.due, d), 0) * 100);
  const pct = tree.pct ?? 0;

  // pace: progress per working day, from the oldest snapshot of the window; from the first started task before
  // there are enough snapshots
  const old = snapshots.find(s => cal.count(addDays(s.day, 1), day) <= PACE_WINDOW && s.day < day);
  const began = tasks.map(t => t.actual_start).filter(Boolean).sort()[0];
  const span = (from, days) => (days >= PACE_MIN ? (pct - from) / days : null);
  let pace = old ? span(old.pct, cal.count(addDays(old.day, 1), day)) : null;
  if (pace === null && began) pace = span(0, cal.count(began, day));
  let forecast = null;
  if (tree.pct === 100) forecast = tasks.map(t => t.actual_done).filter(Boolean).sort().at(-1) ?? null;
  else if (pace > 0 && (100 - pct) / pace <= 2600) forecast = cal.after(day, Math.max(1, Math.ceil((100 - pct) / pace)));

  // curve: at most about 60 points, always with the first, the last and the current day
  const curve = [];
  if (plan.length && withCurve) {
    const days = [...plan.flatMap(p => [p.start ?? p.due, p.due]), ...snapshots.map(s => s.day), day].sort();
    const first = days[0], last = days.at(-1), step = Math.max(1, Math.ceil(daysBetween(first, last) / 60));
    const at = new Set([day, last]);
    for (let d = first; d <= last; d = addDays(d, step)) at.add(d);
    for (const d of [...at].sort()) curve.push({ day: d, pct: planned(d) });
  }
  return {
    today: day, pct: tree.pct, planned_now: plan.length ? planned(addDays(day, -1)) : null, undated, pace: pace === null ? null : Math.round(pace * 100) / 100,
    forecast, due_date: project.due_date, late: forecast && project.due_date ? cal.count(addDays(project.due_date, 1), forecast) : null,
    curve, actual: [...snapshots.filter(s => s.day < day), ...(tree.pct === null ? [] : [{ day, pct }])],
  };
}
