// /api/projects/:projectId — the checklist of a task. Behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need } from '../middleware/scope.js';
import { addItem, changeItem, listItems, openTask, removeItem } from '../services/checklist.js';
import { audit } from '../services/logs.js';
import { newsTx } from '../services/watch.js';
import { bool, forbidden, idParam, oneOf, parse, text } from '../utils/http.js';

const r = Router();
const URL = '/tasks/:id/checklist';
const TEXT = text(300, { required: true });

// Whoever may update the progress of this task, or edit the structure.
const allow = req => task => {
  const { can } = req.scope;
  if (can('structure.edit') || (can('task.progress') && (task.assignee_id === req.user.id || can('task.progress.any')))) return;
  throw forbidden(can('task.progress') ? { reason: 'not_assigned' } : { permission: 'task.progress' });
};
// fn(db, projectId, taskId) → { result, action, itemId, change }; no change: nothing to record
const changing = (req, fn) => newsTx(req, async (db, news) => {
  const { projectId } = req.scope, task = await openTask(db, projectId, idParam(req.params.id), allow(req));
  const { result, action, itemId, change } = await fn(db, projectId, task.id);
  if (change) await news.changed([{ task: task.id, fields: ['checklist'] }]);
  if (change) await audit(db, req, { projectId, action, entity: 'checklist', entityId: itemId, label: task.title_ar, ...change });
  return result;
});

r.get(URL, need('task.view'), async (req, res) => res.json({ items: await listItems({ query }, req.scope.projectId, idParam(req.params.id)) }));

r.post(URL, need('task.view'), async (req, res) => {
  const b = parse(req.body, { text: TEXT }, { required: ['text'] });
  res.status(201).json(await changing(req, async (db, projectId, taskId) => {
    const item = await addItem(db, projectId, taskId, b.text);
    return { result: item, action: 'create', itemId: item.id, change: { after: { item: item.text } } };
  }));
});

r.patch(URL + '/:itemId', need('task.view'), async (req, res) => {
  const itemId = idParam(req.params.itemId), b = parse(req.body, { text: TEXT, done: bool, move: oneOf(['up', 'down']) });
  res.json(await changing(req, async (db, projectId, taskId) => {
    const { item, change } = await changeItem(db, projectId, taskId, itemId, req.user.id, b);
    return { result: item, action: 'update', itemId, change };
  }));
});

r.delete(URL + '/:itemId', need('task.view'), async (req, res) => {
  const itemId = idParam(req.params.itemId);
  res.json(await changing(req, async (db, projectId, taskId) => {
    const row = await removeItem(db, projectId, taskId, itemId);
    return { result: { ok: true }, action: 'remove', itemId, change: { before: { item: row.text } } };
  }));
});

export default r;
