// /api/projects/:projectId — the labels of the project. Behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { COLORS, createLabel, listLabels, removeLabel, updateLabel } from '../services/labels.js';
import { audit } from '../services/logs.js';
import { idParam, oneOf, parse, text } from '../utils/http.js';

const r = Router();
const SPEC = { name: text(40, { required: true }), color: oneOf(COLORS) };
const record = (db, req, action, row, change) => audit(db, req, { projectId: req.scope.projectId, action, entity: 'label', entityId: row.id, label: row.name, ...change });
const shown = ({ name, color }) => ({ ...(name === undefined ? {} : { name }), ...(color === undefined ? {} : { label_color: color }) });   // `color` is the main colour of the branding page

r.get('/labels', need('task.view'), async (req, res) => res.json({ labels: await listLabels({ query }, req.scope.projectId) }));
r.post('/labels', need('structure.edit'), async (req, res) => {
  const fields = parse(req.body, SPEC, { required: ['name'] });
  res.status(201).json(await projectTx(req, async db => {
    const row = await createLabel(db, req.scope.projectId, fields);
    await record(db, req, 'create', row, { after: shown(row) });
    return row;
  }));
});
r.patch('/labels/:id', need('structure.edit'), async (req, res) => {
  const labelId = idParam(req.params.id), fields = parse(req.body, SPEC);
  res.json(await projectTx(req, async db => {
    const { row, change } = await updateLabel(db, req.scope.projectId, labelId, fields);
    if (change) await record(db, req, 'update', row, { before: shown(change.before), after: shown(change.after) });
    return row;
  }));
});
r.delete('/labels/:id', need('structure.edit'), async (req, res) => {
  const labelId = idParam(req.params.id);
  res.json(await projectTx(req, async db => {
    const { row, tasks } = await removeLabel(db, req.scope.projectId, labelId);
    await record(db, req, 'remove', row, { after: { unlabelled_tasks: tasks } });
    return { tasks };
  }));
});

export default r;
