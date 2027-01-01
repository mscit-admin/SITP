// All projects of a person on one page. The figures are those of the pages of each project: services/structure.js and
// services/report.js compute them, this file only puts them side by side.
import { query } from '../db/pool.js';
import { permissionsOf, projectsWith } from './access.js';
import { addDays, loadCalendars, today } from './calendar.js';
import { peopleOf } from './report.js';
import { waitingFor } from './requests.js';
import { schedulesOf } from './structure.js';

export const BEHIND_GAP = 10;            // points under the plan before a project "falls behind"
export const AHEAD = 30;                 // calendar days
const RUNNING = ['planning', 'active'];  // the same projects as in "My tasks" and in the notifications

// Of a project at work that is not complete: why it falls behind. → ['plan'?, 'date'?]
//   plan: BEHIND_GAP points or more under the plan; date: its due date has passed, or the expected finish comes after it
export const behind = (p, overdue) => (!RUNNING.includes(p.status) || p.pct === 100 ? []
  : [p.gap !== null && p.gap <= -BEHIND_GAP && 'plan', (overdue || p.late > 0) && 'date'].filter(Boolean));

// Those that fall behind first, then the most overdue and at-risk tasks; projects that are not at work come last.
const order = (a, b) => RUNNING.includes(b.status) - RUNNING.includes(a.status) || (b.behind.length > 0) - (a.behind.length > 0) || b.overdue - a.overdue || b.at_risk - a.at_risk || (a.gap ?? 0) - (b.gap ?? 0);

export async function dashboardOf(user) {
  const db = { query }, list = await projectsWith(user, 'task.view'), day = today(), cals = await loadCalendars(db, list.map(p => p.id));
  const data = await schedulesOf(db, list, { curve: false, cals });
  const approver = new Map();
  for (const role of new Set(list.map(p => p.role))) approver.set(role, (await permissionsOf(role)).includes('task.approve'));
  const waiting = await waitingFor(user.id, list.filter(p => approver.get(p.role)).map(p => p.id));

  const projects = list.map(({ id, code, name_ar, name_en, status, due_date }) => {
    const s = data.get(id), p = { id, code, name_ar, name_en, status, due_date, pct: s.pct, planned_now: s.planned_now,
      gap: s.pct === null || s.planned_now === null ? null : Math.round((s.pct - s.planned_now) * 10) / 10, forecast: s.forecast, late: s.late,
      tasks: s.tree.tasks, done: s.tree.done, overdue: s.counts.overdue ?? 0, at_risk: s.counts.at_risk ?? 0, requests: waiting.get(id) ?? 0 };
    return { ...p, behind: behind(p, !!due_date && cals.of(id).count(addDays(due_date, 1), day) > 0) };
  }).sort(order);

  const running = projects.filter(p => RUNNING.includes(p.status)), sum = (rows, k) => rows.reduce((a, p) => a + p[k], 0);
  const milestones = running.flatMap(p => data.get(p.id).milestones.filter(m => !m.done_date && m.due_date <= addDays(day, AHEAD))
    .map(m => ({ ...m, project: { id: p.id, code: p.code, name_ar: p.name_ar, name_en: p.name_en } }))).sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : a.id - b.id));
  const tasks = running.flatMap(p => data.get(p.id).states).filter(x => x.t.percent < 100);
  const names = new Map((await query('SELECT id, full_name FROM users WHERE id = ANY($1)', [[...new Set(tasks.map(x => x.t.assignee_id))]])).rows.map(u => [u.id, u.full_name]));
  return {
    today: day, behind_gap: BEHIND_GAP, ahead: AHEAD,
    figures: { active: projects.filter(p => p.status === 'active').length, planning: projects.filter(p => p.status === 'planning').length, overdue: sum(running, 'overdue'), at_risk: sum(running, 'at_risk'),
      milestones_soon: milestones.filter(m => m.schedule.state !== 'overdue').length, milestones_late: milestones.filter(m => m.schedule.state === 'overdue').length, requests: sum(projects, 'requests') },
    projects, milestones,
    people: peopleOf(tasks.map(({ t, s }) => ({ assignee_id: t.assignee_id, assignee: names.get(t.assignee_id) ?? null, percent: t.percent, effort_hours: t.effort_hours, schedule: s })))
      .map(({ id, name, open, overdue, at_risk }) => ({ id, name, open, overdue, at_risk })),
  };
}
