// Critical path method on working days: which open tasks decide the end of the project, and how much later each of the
// others could end without moving it. Pure: the calendar and the day are arguments.
import { addDays } from './calendar.js';

const FAR = 300_000;                     // working days (about 1000 years); a longer plan has no date worth showing

// tasks: live tasks; dependencies: [{ task_id, depends_on_id }]: the first starts on a working day after the second ends.
// → { end, critical, undated, tasks: Map id → { critical, slack, end }, links: Set of the dependencies on the path }
// Only open tasks with a due date are in `tasks`; `undated` counts the open ones without. `end` is null without any.
export function criticalPath(tasks, dependencies, cal, day) {
  const live = tasks.filter(t => !t.archived_at), dated = live.filter(t => t.percent < 100 && t.planned_due);
  const base = cal.lastWorkingDay([day, ...live.flatMap(t => [t.planned_start, t.planned_due, t.actual_done])].reduce((a, d) => (d && d < a ? d : a)));
  // working days before a date; so the first working day from that date on has this number
  const seen = new Map(), at = d => { let n = seen.get(d); if (n === undefined) seen.set(d, n = cal.count(base, addDays(d, -1))); return n; };
  const next = d => at(addDays(d, 1));

  // `to` is the number of the working day after the last one, so that a follower can start on it
  const now = at(day) + 1;                                 // no open task ends before today
  const node = new Map(dated.map(t => {
    // without a start the task lies on its due date, as the chart draws it; a day off is due the working day before
    const from = t.planned_start ? at(t.planned_start) : Math.max(0, next(t.planned_due) - 1);
    return [t.id, { from, days: t.planned_start ? Math.max(1, next(t.planned_due) - from) : 1, before: 0, after: [] }];
  }));
  const done = new Map(live.filter(t => t.percent === 100 && t.actual_done).map(t => [t.id, next(t.actual_done)]));
  for (const d of dependencies) {
    const b = node.get(d.task_id), a = node.get(d.depends_on_id);
    if (!b) continue;
    if (a) { a.after.push([b, d]); b.before++; }
    else if (done.has(d.depends_on_id)) b.from = Math.max(b.from, done.get(d.depends_on_id));
  }

  // forward in the order of the dependencies; tasks in a circle (the database has none) are never reached and stay out
  const order = [...node.values()].filter(n => !n.before);
  let last = 0;
  for (const n of order) {                                  // grows while it is read
    n.to = Math.max(n.from + n.days, now);
    last = Math.max(last, n.to);
    for (const [b] of n.after) { b.from = Math.max(b.from, n.to); if (!--b.before) order.push(b); }
  }
  // backward: a task may end at the latest when the first of its followers has to start
  for (const n of order.toReversed()) n.slack = n.after.reduce((min, [b]) => (b.to === undefined ? min : Math.min(min, b.to + b.slack - b.days)), last) - n.to;

  const dates = new Map(), date = to => {
    if (to > FAR) return null;
    if (!dates.has(to)) {
      let d = addDays(base, to - 1);
      for (let short; (short = to - cal.count(base, d)) > 0;) d = addDays(d, short);
      dates.set(to, d);
    }
    return dates.get(to);
  };
  const links = new Set();
  for (const n of order) if (!n.slack) for (const [b, d] of n.after) if (b.slack === 0 && b.to - b.days === n.to) links.add(d);
  const out = new Map([...node].filter(([, n]) => n.to !== undefined).map(([id, n]) => [id, { critical: n.slack === 0, slack: n.slack, end: date(n.to) }]));
  return { end: order.length ? date(last) : null, critical: order.filter(n => !n.slack).length, undated: live.filter(t => t.percent < 100 && !t.planned_due).length, tasks: out, links };
}
