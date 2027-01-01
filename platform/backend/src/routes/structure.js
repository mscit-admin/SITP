// /api/projects/:projectId/{groups,components,tasks} — behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { STAGES } from '../services/board.js';
import { firstItems } from '../services/checklist.js';
import { saveColumns } from '../services/columns.js';
import { checkDates, structural } from '../services/edits.js';
import { RULES } from '../services/filters.js';
import { lockLabels, MAX as MAX_LABELS, setLabels } from '../services/labels.js';
import { audit } from '../services/logs.js';
import { planOf, setDependencies } from '../services/plan.js';
import { moveDates, restoreDates, MAX as MAX_SHIFT } from '../services/reschedule.js';
import { changeTasks, withPending } from '../services/requests.js';
import { addNote, create, labelOf, listNotes, listTasks, PRIORITIES, REVIEW, scheduleOf, setArchived, TEST, TYPES, update } from '../services/structure.js';
import { newsTx } from '../services/watch.js';
import { bad, bool, date, forbidden, id, idParam, integer, notFound, number, oneOf, parse, requiredDate, str, text } from '../utils/http.js';

const r = Router();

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
const itemTexts = (v, f) => { if (!Array.isArray(v)) throw bad('invalid_field', { field: f }); return v.map(x => text(300, { required: true })(x, f)); };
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

const record = (db, req, level, action, row, change = {}) =>
  audit(db, req, { projectId: req.scope.projectId, action, entity: level, entityId: row.id, label: labelOf(level, row), ...change });

// milestones belong to the schedule, the rest to the structure
for (const [level, base, perm] of [['group', '/groups', 'structure.edit'], ['component', '/components', 'structure.edit'], ['task', '/tasks', 'structure.edit'],
  ['milestone', '/milestones', 'time.set']]) {
  r.post(base, need(perm), async (req, res) => {
    const { depends_on, labels, checklist, ...fields } = parse(req.body, level === 'task' ? { ...SPEC.task, checklist: itemTexts } : SPEC[level], { required: REQUIRED[level] });
    checkDates(fields);
    res.status(201).json(await newsTx(req, async (db, news) => {
      if (labels) await lockLabels(db, req.scope.projectId, labels);
      const row = await create(db, req.scope.projectId, level, fields);
      const deps = depends_on?.length ? await setDependencies(db, req.scope.projectId, row.id, depends_on) : null;
      const tags = labels?.length ? await setLabels(db, req.scope.projectId, row.id, labels) : null;
      if (checklist?.length) await firstItems(db, req.scope.projectId, row.id, checklist);
      if (level === 'task') await news.follows(row.id);
      if (row.assignee_id) await news.assigned([{ task: row.id, person: row.assignee_id }]);
      await record(db, req, level, 'create', row, { after: { ...fields, ...deps?.after, ...tags?.after, ...(checklist?.length ? { checklist } : {}) } });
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

// The three ways to edit tasks. Where the project wants it, the changes of people who may not approve are kept as requests
// (services/requests.js): 202 with `pending`, and the task stays as it is.
const answer = (res, { pending, done }) => (pending?.length ? res.status(202).json({ pending: pending[0] }) : res.json(done[0].row));

// A task edit needs the permission of every kind of field it touches; `version` is the one the user was looking at.
r.patch('/tasks/:id', need('task.progress'), async (req, res) => {
  const task = idParam(req.params.id);
  const { version, depends_on, labels, ...fields } = parse(req.body, { ...SPEC.task, ...ACTUAL, ...PROGRESS, version: integer(1, 2147483647) }, { required: ['version'] });
  if (!Object.keys(fields).length && !depends_on && !labels) throw bad('nothing_to_change');
  if ((depends_on || labels || structural(Object.keys(fields))) && !req.scope.can('structure.edit')) throw forbidden({ permission: 'structure.edit' });
  if (['approved', 'changes_requested'].includes(fields.review_status) && !req.scope.can('task.approve')) throw forbidden({ permission: 'task.approve' });
  answer(res, await newsTx(req, (db, news) => changeTasks(db, req, news, [{ task, version, fields, depends_on, labels }])));
});

// Board: move a task to a column of the project, or to a stage (services/board.js says what that changes).
r.post('/tasks/:id/move', need('task.progress'), async (req, res) => {
  const task = idParam(req.params.id);
  const { version, ...move } = parse(req.body, { stage: oneOf(STAGES), column: id, percent: integer(1, 99), version: integer(1, 2147483647) }, { required: ['version'] });
  if (!move.stage === !move.column) throw bad('invalid_field', { field: 'column' });          // one of the two
  answer(res, await newsTx(req, (db, news) => changeTasks(db, req, news, [{ task, version, move }])));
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
r.get('/plan', need('task.view'), async (req, res) => {
  const plan = await planOf({ query }, req.scope.projectId);
  res.json({ ...plan, tasks: await withPending(req, plan.tasks) });
});

// The same person, dates, priority or type for many tasks at once, or one more label (assigning an imported catalogue). All or nothing.
r.post('/tasks/plan', need('structure.edit'), async (req, res) => {
  const { task_ids, add_label, ...fields } = parse(req.body, { task_ids: idList(1), ...PLAN, ...KIND, add_label: id }, { required: ['task_ids'] });
  if (!Object.keys(fields).length && !add_label) throw bad('nothing_to_change');
  const { pending, done } = await newsTx(req, (db, news) => changeTasks(db, req, news, task_ids.map(task => ({ task, fields, add_label }))));
  if (pending) return res.status(pending.length ? 202 : 200).json({ changed: 0, pending: pending.length });
  res.json({ changed: done.filter(d => d.after).length });
});

// Gantt chart: new dates for one task, and for those that wait for it as far as they have to give way (services/shift.js).
// stamp: what the person saw would happen; if it is no longer that, nothing changes. `undo` goes back to the route below.
const moved = (res, { pending, done }, undo) => (pending ? res.status(pending.length ? 202 : 200).json({ changed: 0, pending: pending.length })
  : res.json({ changed: done.filter(d => d.after).length, ...undo?.(done) }));
r.post('/tasks/shift', need('structure.edit'), async (req, res) => {
  const b = parse(req.body, { task_id: id, version: integer(1, 2147483647), planned_start: requiredDate, planned_due: requiredDate, followers: bool, stamp: text(20) },
    { required: ['task_id', 'version', 'followers', 'stamp'] });
  if (!b.planned_start && !b.planned_due) throw bad('nothing_to_change');
  moved(res, await newsTx(req, (db, news) => moveDates(db, req, news, b)),
    done => ({ undo: done.filter(d => d.after).map(({ row, before }) => [row.id, row.version, ...['planned_start', 'planned_due'].map(k => (k in before ? before[k] : row[k]))]) }));
});
// [[id, version, start, due], ...]: exactly these dates again, while no one has changed the tasks since. All or nothing.
const dateList = (v, f) => {
  if (!Array.isArray(v) || !v.length || v.length > MAX_SHIFT || v.some(x => !Array.isArray(x) || x.length !== 4) || new Set(v.map(x => x[0])).size !== v.length) throw bad('invalid_field', { field: f });
  return v.map(([task, version, start, due]) => ({ task: id(task, f), version: integer(1, 2147483647)(version, f), fields: { planned_start: date(start, f), planned_due: date(due, f) } }));
};
r.post('/tasks/shift/undo', need('structure.edit'), async (req, res) => {
  const { tasks } = parse(req.body, { tasks: dateList }, { required: ['tasks'] });
  moved(res, await newsTx(req, (db, news) => restoreDates(db, req, news, tasks)));
});

const optId = v => (v === undefined ? undefined : idParam(v));
const page = (v, d, max) => (/^\d{1,7}$/.test(v ?? '') ? Math.min(Number(v), max) : d);
r.get('/tasks', need('task.view'), async (req, res) => {
  const q = req.query, field = f => (q[f] === undefined ? undefined : RULES[f](q[f], f)), assignee = field('assignee');
  const list = await listTasks({ query }, req.scope.projectId, {
    componentId: field('component_id'), groupId: optId(q.group_id), search: str(q.q, 100), code: req.scope.project.code,
    testStatus: field('test_status'), reviewStatus: field('review_status'),
    priority: field('priority'), type: field('type'), labelId: field('label'), sort: field('sort'),
    assigneeId: assignee === 'none' ? 0 : assignee === 'me' ? req.user.id : assignee,
    schedule: field('schedule'),
    archived: q.archived === '1', limit: Math.max(1, page(q.limit, 50, 200)), offset: page(q.offset, 0, 1e7),
  });
  res.json({ ...list, tasks: await withPending(req, list.tasks) });
});

// One task by its number (the 125 of ERP-125), also an archived one.
r.get('/tasks/number/:n', need('task.view'), async (req, res) => {
  const { tasks } = await listTasks({ query }, req.scope.projectId, { number: idParam(req.params.n), archived: true, limit: 1, offset: 0 });
  if (!tasks.length) throw notFound('task_not_found');
  res.json({ task: (await withPending(req, tasks))[0] });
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
