// New dates on the Gantt chart, and what they mean for the tasks that wait. Pure, and used on both sides: the chart shows with
// it what will happen (frontend components/ganttDrag.js), the server does it (services/reschedule.js).
import { addDays } from './workdays.js';

// The dates contradict the dependency: the task is planned to start (or, without a start, to end) too early.
export function datesConflict(task, before) {
  if (before.percent === 100 || task.percent === 100 || !before.planned_due) return false;
  return task.planned_start ? task.planned_start <= before.planned_due : !!task.planned_due && task.planned_due < before.planned_due;
}

const working = (d, cal) => (cal.isWorking(d) ? d : cal.after(d, 1));
// The task from `start` on, with as many working days as it has now; without a start, its due date on that day.
const from = (t, start, cal) => {
  if (!t.planned_start) return { planned_start: null, planned_due: start };
  return { planned_start: start, planned_due: t.planned_due && cal.after(start, Math.max(1, cal.count(t.planned_start, t.planned_due)) - 1) };
};
// The whole task n days later (or earlier); on a day off it goes on to the next working day.
export const moveBy = (t, n, cal) => (n ? from(t, working(addDays(t.planned_start ?? t.planned_due, n), cal), cal) : { planned_start: t.planned_start, planned_due: t.planned_due });

// cal: the calendar of every task, or a function from a task to its calendar: each keeps the number of its own working days.
// tasks: live tasks; dependencies: [{ task_id, depends_on_id }]; to: { planned_start?, planned_due? } of the task `id`.
// → [{ id, version, planned_start, planned_due }]: first the task itself, then those it pushes, in the order of the
// dependencies; empty when its dates stay. Followers are pushed when it ends later than it did, only as far as they
// contradict it, and never pulled earlier. Finished ones stay, and hold nobody up.
export function shiftTasks({ tasks, dependencies }, cal, id, to, followers) {
  const calOf = typeof cal === 'function' ? cal : () => cal;
  const by = new Map(tasks.map(t => [t.id, t])), root = by.get(id), next = { planned_start: root.planned_start, planned_due: root.planned_due, ...to };
  if (next.planned_start === root.planned_start && next.planned_due === root.planned_due) return [];
  const out = new Map([[id, { id, version: root.version, ...next }]]);
  if (!followers || !next.planned_due || next.planned_due <= (root.planned_due ?? '')) return [...out.values()];

  const after = Map.groupBy(dependencies, d => d.depends_on_id), waits = new Map();       // task → how many of the tasks reached before it are not done here
  const open = i => (after.get(i) ?? []).map(d => d.task_id).filter(x => by.has(x) && by.get(x).percent < 100);
  const reached = [id], seen = new Set(reached);
  for (const i of reached) for (const x of open(i)) { waits.set(x, (waits.get(x) ?? 0) + 1); if (!seen.has(x)) { seen.add(x); reached.push(x); } }
  const order = [id], end = new Map();                     // end: the latest new end before a task
  for (const i of order) {                                 // grows while it is read; a circle (the database has none) stays out
    const t = by.get(i), due = end.get(i), c = calOf(t);
    if (due && datesConflict(t, { percent: 0, planned_due: due })) out.set(i, { id: i, version: t.version, ...from(t, t.planned_start ? c.after(due, 1) : working(due, c), c) });
    const now = out.get(i)?.planned_due;
    for (const x of open(i)) {
      if (now && !(end.get(x) > now)) end.set(x, now);
      waits.set(x, waits.get(x) - 1);
      if (!waits.get(x)) order.push(x);
    }
  }
  return [...out.values()];
}

// A short mark of a result: two sides that have the same one mean the same tasks, in the same versions, with the same new
// dates. It guards against changes made meanwhile, not against people (cyrb53, a plain hash).
export function stampOf(list) {
  const s = list.map(t => [t.id, t.version, t.planned_start, t.planned_due].join()).sort().join(';');
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
