// /api/projects/:projectId/{groups,components,tasks} — behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { moveTo, stageOf, STAGES } from '../services/board.js';
import { today } from '../services/calendar.js';
import { columnOf, columnsOf, lockColumn, saveColumns } from '../services/columns.js';
import { lockLabels, MAX as MAX_LABELS, setLabels } from '../services/labels.js';
import { audit } from '../services/logs.js';
import { planOf, setDependencies } from '../services/plan.js';
import { addNote, create, labelOf, listNotes, listTasks, PRIORITIES, scheduleOf, setArchived, touch, TYPES, update } from '../services/structure.js';
import { newsTx } from '../services/watch.js';
import { bad, date, forbidden, id, idParam, integer, notFound, number, oneOf, parse, requiredDate, str, text } from '../utils/http.js';

const r = Router();
const TEST = ['not_tested', 'passed', 'failed', 'retest'];
const REVIEW = ['not_reviewed', 'in_review', 'changes_requested', 'approved'];

const common = { weight: number(0, 100000), sort: integer(-100000, 100000) };
const names = { name_ar: text(200, { required: true }), name_en: text(200, { required: true }) };
const PLAN = { assignee_id: (v, f) => (v === null ? null : id(v, f)), planned_start: date, planned_due: date };
const idList = min => (v, f) => {
  if (!Array.isArray(v) || v.length < min || v.length > 200) throw bad('invalid_field', { field: f });
  return [...new Set(v.map(x => id(x, f)))].sort((a, b) => a - b);
};
const KIND = { priority: oneOf(PRIORITIES), type: oneOf(TYPES) };
const labelList = (v, f) => { const ids = idList(0)(v, f); if (ids.length > MAX_LABELS) throw bad('too_many_labels', { max: MAX_LABELS }); return ids; };
const ACTUAL = { actual_start: date, actual_done: date };
const SPEC = {
  group: { ...names, ...common },
  component: { ...names, ...common, group_id: id },
  task: { title_ar: text(300, { required: true }), title_en: text(300, { required: true }), description: text(5000),
    ...common, component_id: id, ...PLAN, ...KIND, effort_hours: (v, f) => (v === null || v === '' ? null : number(0, 100000)(v, f)), depends_on: idList(0), labels: labelList },
  milestone: { ...names, due_date: requiredDate, done_date: date },
};
const REQUIRED = { group: ['name_ar', 'name_en'], component: ['name_ar', 'name_en', 'group_id'], task: ['title_ar', 'title_en', 'component_id'],
  milestone: ['name_ar', 'name_en', 'due_date'] };
const PROGRESS = { percent: integer(0, 100), test_status: oneOf(TEST), review_status: oneOf(REVIEW) };

// Dates that contradict each other or the progress. Finishing and reopening a task sets its actual dates; a manager
// can correct them.
function checkDates(t) {
  if (t.planned_start && t.planned_due && t.planned_due < t.planned_start) throw bad('due_before_start');
  if ([t.actual_start, t.actual_done, t.done_date].some(d => d && d > today())) throw bad('actual_in_future');
  if (t.actual_done && (!t.actual_start || t.actual_done < t.actual_start)) throw bad('done_before_start');
}
function prepareTask(old, fields) {
  const t = { ...old, ...fields };
  if (fields.percent !== undefined && fields.percent !== old.percent) {
    if (t.percent > 0 && !t.actual_start) t.actual_start = today();
    if (t.percent === 0 && !('actual_start' in fields)) t.actual_start = null;
    if (t.percent < 100 && !('actual_done' in fields)) t.actual_done = null;
    if (t.percent === 100 && !t.actual_done) t.actual_done = today();
  }
  if (t.test_status === 'passed' && t.percent !== 100) throw bad('passed_requires_100');
  if ((t.percent === 100) !== !!t.actual_done) throw bad('done_requires_100');
  checkDates(t);
  return { ...fields, actual_start: t.actual_start, actual_done: t.actual_done };
}

const record = (db, req, level, action, row, change = {}) =>
  audit(db, req, { projectId: req.scope.projectId, action, entity: level, entityId: row.id, label: labelOf(level, row), ...change });

// milestones belong to the schedule, the rest to the structure
for (const [level, base, perm] of [['group', '/groups', 'structure.edit'], ['component', '/components', 'structure.edit'], ['task', '/tasks', 'structure.edit'],
  ['milestone', '/milestones', 'time.set']]) {
  r.post(base, need(perm), async (req, res) => {
    const { depends_on, labels, ...fields } = parse(req.body, SPEC[level], { required: REQUIRED[level] });
    checkDates(fields);
    res.status(201).json(await newsTx(req, async (db, news) => {
      if (labels) await lockLabels(db, req.scope.projectId, labels);
      const row = await create(db, req.scope.projectId, level, fields);
      const deps = depends_on?.length ? await setDependencies(db, req.scope.projectId, row.id, depends_on) : null;
      const tags = labels?.length ? await setLabels(db, req.scope.projectId, row.id, labels) : null;
      if (level === 'task') await news.follows(row.id);
      if (row.assignee_id) await news.assigned([{ task: row.id, person: row.assignee_id }]);
      await record(db, req, level, 'create', row, { after: { ...fields, ...deps?.after, ...tags?.after } });
      return row;
    }));
  });
  for (const action of ['archive', 'restore']) {
    r.post(`${base}/:id/${action}`, need(perm), async (req, res) => {
      const itemId = idParam(req.params.id);
      res.json(await newsTx(req, async (db, news) => {
        const row = await setArchived(db, req.scope.projectId, level, itemId, action === 'archive');
        if (level === 'task') await news.changed([{ task: row.id, fields: [action + 'd'] }]);
        await record(db, req, level, action, row);
        return row;
      }));
    });
  }
  if (level === 'task') continue;
  r.patch(`${base}/:id`, need(perm), async (req, res) => {
    const itemId = idParam(req.params.id), fields = parse(req.body, SPEC[level]);
    res.json(await projectTx(req, async db => {
      const { row, change } = await update(db, req.scope.projectId, level, itemId, fields, { prepare: (old, f) => { checkDates({ ...old, ...f }); return f; } });
      if (change) await record(db, req, level, 'update', row, change);
      return row;
    }));
  });
}

// A task edit needs the permission of every kind of field it touches; `version` is the one the user was looking at.
r.patch('/tasks/:id', need('task.progress'), async (req, res) => {
  const taskId = idParam(req.params.id);
  const { version, depends_on, labels, ...fields } = parse(req.body, { ...SPEC.task, ...ACTUAL, ...PROGRESS, version: integer(1, 2147483647) }, { required: ['version'] });
  if (!Object.keys(fields).length && !depends_on && !labels) throw bad('nothing_to_change');
  if ((depends_on || labels || Object.keys(fields).some(k => k in SPEC.task || k in ACTUAL)) && !req.scope.can('structure.edit')) throw forbidden({ permission: 'structure.edit' });
  if (['approved', 'changes_requested'].includes(fields.review_status) && !req.scope.can('task.approve')) throw forbidden({ permission: 'task.approve' });
  res.json(await newsTx(req, async (db, news) => {
    if (labels) await lockLabels(db, req.scope.projectId, labels);
    const { row, change } = await update(db, req.scope.projectId, 'task', taskId, fields, { version, prepare: (old, f) => {
      if (old.assignee_id !== req.user.id && !req.scope.can('task.progress.any')) throw forbidden({ reason: 'not_assigned' });
      const reopens = (f.review_status && f.review_status !== 'approved') || f.percent < old.percent;
      if (old.review_status === 'approved' && reopens && !req.scope.can('task.approve')) throw forbidden({ permission: 'task.approve' });
      return prepareTask(old, f);
    } });
    const deps = depends_on ? await setDependencies(db, req.scope.projectId, taskId, depends_on) : null;
    const tags = labels ? await setLabels(db, req.scope.projectId, taskId, labels) : null;
    if (!change && !deps && !tags) return row;
    // both are stored beside the task, but the next edit must be based on them too
    if (!change) row.version = await touch(db, req.scope.projectId, taskId);
    await news.changed([{ task: row.id, change }]);
    await record(db, req, 'task', 'update', row, { before: { ...change?.before, ...deps?.before, ...tags?.before }, after: { ...change?.after, ...deps?.after, ...tags?.after } });
    return row;
  }));
});

// Board: move a task to a column of the project, or to a stage (services/board.js says what that changes).
r.post('/tasks/:id/move', need('task.progress'), async (req, res) => {
  const taskId = idParam(req.params.id);
  const b = parse(req.body, { stage: oneOf(STAGES), column: id, percent: integer(1, 99), version: integer(1, 2147483647) }, { required: ['version'] });
  if (!b.stage === !b.column) throw bad('invalid_field', { field: 'column' });          // one of the two
  res.json(await newsTx(req, async (db, news) => {
    const column = b.column && await lockColumn(db, req.scope.projectId, b.column), columns = await columnsOf(db, req.scope.projectId);
    const stage = column?.stage ?? b.stage, mayApprove = req.scope.can('task.approve');
    let from;
    const { row, change } = await update(db, req.scope.projectId, 'task', taskId, {}, { version: b.version, prepare: old => {
      if (old.assignee_id !== req.user.id && !req.scope.can('task.progress.any')) throw forbidden({ reason: 'not_assigned' });
      from = columnOf(columns, old, stageOf(old));
      if (!column) return prepareTask(old, moveTo(old, stage, { percent: b.percent, mayApprove, day: today() }));
      if (from.id === column.id) return {};
      if (from.stage === 'done' && !mayApprove) throw forbidden({ permission: 'task.approve' });
      return { ...prepareTask(old, moveTo(old, stage, { percent: b.percent, mayApprove, day: today() })), board_column_id: column.id };
    } });
    if (change) {
      // the audit trail names the columns; their ids mean nothing once a column is gone
      const { board_column_id: a, ...before } = change.before, { board_column_id: z, ...after } = change.after;
      const to = columnOf(columns, row, stageOf(row));
      await news.changed([{ task: row.id, change, fields: to.key === from.key ? [] : ['board_column'] }]);
      await record(db, req, 'task', 'update', row, from.id && to.id !== from.id
        ? { before: { ...before, board_column: from.name_ar }, after: { ...after, board_column: to.name_ar } } : { before, after });
    }
    return row;
  }));
});

// The columns of the board, saved as a whole with the revision the user was looking at; null: the standard ones.
const columnList = (v, f) => {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length > 12) throw bad('invalid_field', { field: f });
  return v.map(c => ({ name_en: '', ...parse(c, { id, stage: oneOf(STAGES), name_ar: text(40, { required: true }), name_en: text(40) }, { required: ['stage', 'name_ar'] }) }));
};
r.put('/board/columns', need('project.manage'), async (req, res) => {
  const b = parse(req.body, { columns: columnList, revision: text(16) }, { required: ['columns', 'revision'] });
  await projectTx(req, async db => {
    const change = await saveColumns(db, req.scope.projectId, b.columns, b.revision);
    if (change) await audit(db, req, { projectId: req.scope.projectId, action: 'update', entity: 'board', label: req.scope.project.name_ar, ...change });
  });
  res.json({ ok: true });
});

// Board and Gantt chart
r.get('/plan', need('task.view'), async (req, res) => res.json(await planOf({ query }, req.scope.projectId)));

// The same person, dates, priority or type for many tasks at once, or one more label (assigning an imported catalogue). All or nothing.
r.post('/tasks/plan', need('structure.edit'), async (req, res) => {
  const { task_ids, add_label, ...fields } = parse(req.body, { task_ids: idList(1), ...PLAN, ...KIND, add_label: id }, { required: ['task_ids'] });
  if (!Object.keys(fields).length && !add_label) throw bad('nothing_to_change');
  res.json(await newsTx(req, async (db, news) => {
    if (add_label) await lockLabels(db, req.scope.projectId, [add_label]);
    const changed = [];
    for (const taskId of task_ids) {
      const { row, change } = await update(db, req.scope.projectId, 'task', taskId, fields, { prepare: (old, f) => { checkDates({ ...old, ...f }); return f; } });
      const tags = add_label ? await setLabels(db, req.scope.projectId, taskId, [add_label], { add: true }) : null;
      if (!change && !tags) continue;
      changed.push({ task: taskId, change, tags, row });
      if (!change) await touch(db, req.scope.projectId, taskId);
    }
    await news.changed(changed);                           // all in one statement
    for (const { row, change, tags } of changed) await record(db, req, 'task', 'update', row, { before: { ...change?.before, ...tags?.before }, after: { ...change?.after, ...tags?.after } });
    return { changed: changed.length };
  }));
});

const optId = v => (v === undefined ? undefined : idParam(v));
const optEnum = (v, list, f) => (v === undefined ? undefined : oneOf(list)(v, f));
const page = (v, d, max) => (/^\d{1,7}$/.test(v ?? '') ? Math.min(Number(v), max) : d);
r.get('/tasks', need('task.view'), async (req, res) => {
  const q = req.query;
  res.json(await listTasks({ query }, req.scope.projectId, {
    componentId: optId(q.component_id), groupId: optId(q.group_id), search: str(q.q, 100), code: req.scope.project.code,
    testStatus: optEnum(q.test_status, TEST, 'test_status'), reviewStatus: optEnum(q.review_status, REVIEW, 'review_status'),
    priority: optEnum(q.priority, PRIORITIES, 'priority'), type: optEnum(q.type, TYPES, 'type'), labelId: optId(q.label), sort: optEnum(q.sort, ['priority'], 'sort'),
    assigneeId: q.assignee === 'none' ? 0 : q.assignee === 'me' ? req.user.id : optId(q.assignee),
    schedule: optEnum(q.schedule, ['overdue', 'at_risk', 'on_track', 'no_date', 'done'], 'schedule'),
    archived: q.archived === '1', limit: Math.max(1, page(q.limit, 50, 200)), offset: page(q.offset, 0, 1e7),
  }));
});

// One task by its number (the 125 of ERP-125), also an archived one.
r.get('/tasks/number/:n', need('task.view'), async (req, res) => {
  const { tasks } = await listTasks({ query }, req.scope.projectId, { number: idParam(req.params.n), archived: true, limit: 1, offset: 0 });
  if (!tasks.length) throw notFound('task_not_found');
  res.json({ task: tasks[0] });
});

r.get('/schedule', need('task.view'), async (req, res) => res.json(await scheduleOf({ query }, req.scope.project)));

r.get('/tasks/:id/notes', need('task.view'), async (req, res) => {
  res.json({ notes: await listNotes({ query }, req.scope.projectId, idParam(req.params.id)) });
});
r.post('/tasks/:id/notes', need('task.progress'), async (req, res) => {
  const taskId = idParam(req.params.id);
  const body = parse(req.body, { text: text(4000, { required: true }) }, { required: ['text'] });
  res.status(201).json(await newsTx(req, async (db, news) => {
    const { task, note } = await addNote(db, req.scope.projectId, taskId, req.user, body.text);
    await news.noted(taskId, body.text);
    await record(db, req, 'task', 'note', task, { after: { note: body.text } });
    return note;
  }));
});

export default r;
