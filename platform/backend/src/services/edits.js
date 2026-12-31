// The edit of ONE task and every rule about it, whichever way it comes: the task page and the list, the board, many tasks
// at once, or a request that was approved (services/requests.js).
import { bad, forbidden } from '../utils/http.js';
import { moveTo, stageOf } from './board.js';
import { today } from './calendar.js';
import { columnOf, columnsOf, lockColumn } from './columns.js';
import { lockLabels, setLabels } from './labels.js';
import { audit } from './logs.js';
import { setDependencies } from './plan.js';
import { labelOf, touch, update } from './structure.js';

// Dates that contradict each other or the progress. Finishing and reopening a task sets its actual dates; a manager
// can correct them.
export function checkDates(t) {
  if (t.planned_start && t.planned_due && t.planned_due < t.planned_start) throw bad('due_before_start');
  if ([t.actual_start, t.actual_done, t.done_date].some(d => d && d > today())) throw bad('actual_in_future');
  if (t.actual_done && (!t.actual_start || t.actual_done < t.actual_start)) throw bad('done_before_start');
}
// day: when the progress was made
function prepareTask(old, fields, day) {
  const t = { ...old, ...fields };
  if (fields.percent !== undefined && fields.percent !== old.percent) {
    if (t.percent > 0 && !t.actual_start) t.actual_start = day;
    if (t.percent === 0 && !('actual_start' in fields)) t.actual_start = null;
    if (t.percent < 100 && !('actual_done' in fields)) t.actual_done = null;
    if (t.percent === 100 && !t.actual_done) t.actual_done = t.actual_start > day ? t.actual_start : day;
  }
  if (t.test_status === 'passed' && t.percent !== 100) throw bad('passed_requires_100');
  if ((t.percent === 100) !== !!t.actual_done) throw bad('done_requires_100');
  checkDates(t);
  return { ...fields, actual_start: t.actual_start, actual_done: t.actual_done };
}

const PROGRESS = ['percent', 'test_status', 'review_status', 'board_column_id', 'board_column'];
// Everything but the progress needs structure.edit. A move on the board may set the dates that go with its stage.
export const structural = (keys, moved = false) => keys.some(k => !PROGRESS.includes(k) && !(moved && ['actual_start', 'actual_done'].includes(k)));

// What a move { stage } or { column, percent } changes. The column is one of `columns`.
export function moveFields(old, move, columns, { mayApprove }) {
  const column = move.column && columns.find(c => c.id === move.column), from = columnOf(columns, old, stageOf(old));
  if (column && from.id === column.id) return {};
  if (column && from.stage === 'done' && !mayApprove) throw forbidden({ permission: 'task.approve' });
  return { ...moveTo(old, column?.stage ?? move.stage, { percent: move.percent, mayApprove, day: today() }), ...(column ? { board_column_id: column.id } : {}) };
}

// Labels and columns are locked before the tasks, in the order their removal takes them.
export async function lockBeside(db, projectId, labels, columns) {
  const unique = l => [...new Set(l.filter(Boolean))].sort((a, b) => a - b);
  if (unique(labels).length) await lockLabels(db, projectId, unique(labels));
  for (const c of unique(columns)) await lockColumn(db, projectId, c);
}

// x: { task, version?, fields | move, depends_on?, labels? | add_label?, moved?, day? }; moved: `fields` came from a move.
// → { task, row, change, fields, before, after }: change and fields for the news, before and after for the audit trail
// (both missing when nothing changed). Labels and columns are locked already (lockBeside).
export async function editTask(db, projectId, { id: me, can }, x) {
  const columns = x.move || x.moved ? await columnsOf(db, projectId) : null, task = x.task;
  let from;
  const { row, change } = await update(db, projectId, 'task', task, x.fields ?? {}, { version: x.version, prepare: (old, f) => {
    if (old.assignee_id !== me && !can('task.progress.any')) throw forbidden({ reason: 'not_assigned' });
    if (columns) from = columnOf(columns, old, stageOf(old));
    if (x.move) f = moveFields(old, x.move, columns, { mayApprove: can('task.approve') });
    else {
      const reopens = (f.review_status && f.review_status !== 'approved') || f.percent < old.percent;
      if (old.review_status === 'approved' && reopens && !can('task.approve')) throw forbidden({ permission: 'task.approve' });
    }
    return prepareTask(old, f, x.day ?? today());
  } });
  const deps = x.depends_on ? await setDependencies(db, projectId, task, x.depends_on) : null;
  const tags = x.add_label ? await setLabels(db, projectId, task, [x.add_label], { add: true }) : x.labels ? await setLabels(db, projectId, task, x.labels) : null;
  if (!change && !deps && !tags) return { task, row, change: null };
  // both are stored beside the task, but the next edit must be based on them too
  if (!change) row.version = await touch(db, projectId, task);
  const before = { ...change?.before, ...deps?.before, ...tags?.before }, after = { ...change?.after, ...deps?.after, ...tags?.after };
  let fields = [];
  if (columns) {
    // the audit trail names the columns; their ids mean nothing once a column is gone
    const to = columnOf(columns, row, stageOf(row));
    delete before.board_column_id; delete after.board_column_id;
    if (from.id && to.id !== from.id) { before.board_column = from.name_ar; after.board_column = to.name_ar; }
    if (to.key !== from.key) fields = ['board_column'];
  }
  return { task, row, change, fields, before, after };
}

// The edits with their news and audit rows. news: from newsTx (services/watch.js); by: how the news names who did it
export async function applyEdits(db, req, news, list, { who = { id: req.user.id, can: req.scope.can }, by } = {}) {
  const { projectId } = req.scope, done = [];
  for (const x of list) done.push(await editTask(db, projectId, who, x));
  const changed = done.filter(d => d.after);
  await news.changed(changed, by);                       // all in one statement
  for (const { row, before, after } of changed) await audit(db, req, { projectId, action: 'update', entity: 'task', entityId: row.id, label: labelOf('task', row), before, after });
  return done;
}
