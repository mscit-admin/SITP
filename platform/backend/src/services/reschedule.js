// Dates changed on the Gantt chart. What follows from them is computed in services/shift.js, as the page did before asking;
// the change itself is an edit of tasks like any other (services/requests.js).
import { bad, conflict, HttpError } from '../utils/http.js';
import { loadCalendars } from './calendar.js';
import { datesOf } from './plan.js';
import { changeTasks } from './requests.js';
import { shiftTasks, stampOf } from './shift.js';
import { lockTask } from './structure.js';

export const MAX = 2000;                                 // tasks at once; the undo of as many still fits into a request

// Tasks are locked in the order of their ids, so two of these at once never wait for each other. A task that someone
// else changed after it was read is refused by its version.
const change = (db, req, news, list, refusal) => changeTasks(db, req, news, list.sort((a, b) => a.task - b.task))
  .catch(e => { throw e instanceof HttpError && e.code === 'changed_meanwhile' ? conflict(refusal) : e; });

export async function moveDates(db, req, news, { task_id, version, followers, stamp, ...to }) {
  const { projectId } = req.scope, cals = await loadCalendars(db, [projectId]), plan = await datesOf(db, projectId);
  const task = plan.tasks.find(t => t.id === task_id);
  if (!task) { await lockTask(db, projectId, task_id); throw conflict('item_archived'); }         // or it does not exist here
  if (task.version !== version) throw conflict('changed_meanwhile');
  if (task.percent === 100) throw conflict('shift_finished');
  const { planned_start, planned_due } = { ...task, ...to };
  if (planned_start && planned_due && planned_due < planned_start) throw bad('due_before_start');
  const list = shiftTasks(plan, t => cals.of(projectId, t.assignee_id), task_id, to, followers);
  if (stampOf(list) !== stamp) throw conflict('plan_changed');
  if (!list.length) throw bad('nothing_to_change');
  if (list.length > MAX) throw bad('shift_too_many', { max: MAX });
  if (list.some(t => t.planned_start >= '2100' || t.planned_due >= '2100')) throw bad('shift_too_far');
  return change(db, req, news, list.map(t => ({ task: t.id, version: t.version, fields: { planned_start: t.planned_start, planned_due: t.planned_due } })), 'plan_changed');
}

export const restoreDates = (db, req, news, list) => change(db, req, news, list, 'undo_changed');
