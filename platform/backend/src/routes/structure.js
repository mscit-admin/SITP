// /api/projects/:projectId/{groups,components,tasks} — behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { audit } from '../services/logs.js';
import { addNote, create, labelOf, listNotes, listTasks, setArchived, update } from '../services/structure.js';
import { bad, forbidden, id, idParam, integer, number, oneOf, parse, str, text } from '../utils/http.js';

const r = Router();
const TEST = ['not_tested', 'passed', 'failed', 'retest'];
const REVIEW = ['not_reviewed', 'in_review', 'changes_requested', 'approved'];

const common = { weight: number(0, 100000), sort: integer(-100000, 100000) };
const names = { name_ar: text(200, { required: true }), name_en: text(200, { required: true }) };
const SPEC = {
  group: { ...names, ...common },
  component: { ...names, ...common, group_id: id },
  task: { title_ar: text(300, { required: true }), title_en: text(300, { required: true }), description: text(5000),
    ...common, component_id: id },
};
const REQUIRED = { group: ['name_ar', 'name_en'], component: ['name_ar', 'name_en', 'group_id'], task: ['title_ar', 'title_en', 'component_id'] };
const PROGRESS = { percent: integer(0, 100), test_status: oneOf(TEST), review_status: oneOf(REVIEW) };

const record = (db, req, level, action, row, change = {}) =>
  audit(db, req, { projectId: req.scope.projectId, action, entity: level, entityId: row.id, label: labelOf(level, row), ...change });

for (const [level, base] of [['group', '/groups'], ['component', '/components'], ['task', '/tasks']]) {
  r.post(base, need('structure.edit'), async (req, res) => {
    const fields = parse(req.body, SPEC[level], { required: REQUIRED[level] });
    res.status(201).json(await projectTx(req, async db => {
      const row = await create(db, req.scope.projectId, level, fields);
      await record(db, req, level, 'create', row, { after: fields });
      return row;
    }));
  });
  for (const action of ['archive', 'restore']) {
    r.post(`${base}/:id/${action}`, need('structure.edit'), async (req, res) => {
      const itemId = idParam(req.params.id);
      res.json(await projectTx(req, async db => {
        const row = await setArchived(db, req.scope.projectId, level, itemId, action === 'archive');
        await record(db, req, level, action, row);
        return row;
      }));
    });
  }
  if (level === 'task') continue;
  r.patch(`${base}/:id`, need('structure.edit'), async (req, res) => {
    const itemId = idParam(req.params.id), fields = parse(req.body, SPEC[level]);
    res.json(await projectTx(req, async db => {
      const { row, change } = await update(db, req.scope.projectId, level, itemId, fields);
      if (change) await record(db, req, level, 'update', row, change);
      return row;
    }));
  });
}

// A task edit needs the permission of every kind of field it touches; `version` is the one the user was looking at.
r.patch('/tasks/:id', need('task.progress'), async (req, res) => {
  const taskId = idParam(req.params.id);
  const { version, ...fields } = parse(req.body, { ...SPEC.task, ...PROGRESS, version: integer(1, 2147483647) }, { required: ['version'] });
  if (!Object.keys(fields).length) throw bad('nothing_to_change');
  if (Object.keys(fields).some(k => k in SPEC.task) && !req.scope.can('structure.edit')) throw forbidden({ permission: 'structure.edit' });
  if (['approved', 'changes_requested'].includes(fields.review_status) && !req.scope.can('task.approve')) throw forbidden({ permission: 'task.approve' });
  res.json(await projectTx(req, async db => {
    const { row, change } = await update(db, req.scope.projectId, 'task', taskId, fields, { version, check: t => {
      if (t.test_status === 'passed' && t.percent !== 100) throw bad('passed_requires_100');
    } });
    if (change) await record(db, req, 'task', 'update', row, change);
    return row;
  }));
});

const optId = v => (v === undefined ? undefined : idParam(v));
const optEnum = (v, list, f) => (v === undefined ? undefined : oneOf(list)(v, f));
const page = (v, d, max) => (/^\d{1,7}$/.test(v ?? '') ? Math.min(Number(v), max) : d);
r.get('/tasks', need('task.view'), async (req, res) => {
  const q = req.query;
  res.json(await listTasks({ query }, req.scope.projectId, {
    componentId: optId(q.component_id), groupId: optId(q.group_id), search: str(q.q, 100),
    testStatus: optEnum(q.test_status, TEST, 'test_status'), reviewStatus: optEnum(q.review_status, REVIEW, 'review_status'),
    archived: q.archived === '1', limit: Math.max(1, page(q.limit, 50, 200)), offset: page(q.offset, 0, 1e7),
  }));
});

r.get('/tasks/:id/notes', need('task.view'), async (req, res) => {
  res.json({ notes: await listNotes({ query }, req.scope.projectId, idParam(req.params.id)) });
});
r.post('/tasks/:id/notes', need('task.progress'), async (req, res) => {
  const taskId = idParam(req.params.id);
  const body = parse(req.body, { text: text(4000, { required: true }) }, { required: ['text'] });
  res.status(201).json(await projectTx(req, async db => {
    const { task, note } = await addNote(db, req.scope.projectId, taskId, req.user, body.text);
    await record(db, req, 'task', 'note', task, { after: { note: body.text } });
    return note;
  }));
});

export default r;
