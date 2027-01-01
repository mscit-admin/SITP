// /api/projects/:projectId/filters — saved filters of the task list and the board. Behind projectScope (middleware/scope.js).
// Only shared ones are in the audit trail: they change what the whole project finds under a name. A personal one is a private
// convenience like a bookmark, and the trail is read by others.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { BUILTIN, createFilter, listFilters, removeFilter, RULES, setDefault, shown, updateFilter } from '../services/filters.js';
import { audit } from '../services/logs.js';
import { bool, forbidden, id, idParam, oneOf, parse, text } from '../utils/http.js';

const r = Router();
const SPEC = { name: text(60, { required: true }), fields: v => parse(v, RULES), shared: bool };
const canEdit = req => req.scope.can('structure.edit');
const record = (db, req, row, change) => audit(db, req, { projectId: req.scope.projectId, entity: 'filter', entityId: row.id, label: row.name, ...change });

r.get('/filters', need('task.view'), async (req, res) => res.json(await listFilters({ query }, req.scope.projectId, req.user, canEdit(req))));
r.post('/filters', need('task.view'), async (req, res) => {
  const f = parse(req.body, SPEC, { required: ['name', 'fields'] });
  if (f.shared && !canEdit(req)) throw forbidden({ permission: 'structure.edit' });
  res.status(201).json(await projectTx(req, async db => {
    const row = await createFilter(db, req.scope.projectId, req.user, f);
    if (row.shared) await record(db, req, row, { action: 'share', after: await shown(db, req.scope.projectId, row) });
    return row;
  }));
});
r.put('/filters/default', need('task.view'), async (req, res) => {
  const { page, use } = parse(req.body, { page: oneOf(['list', 'board']), use: (v, f) => (v === null ? v : typeof v === 'string' ? oneOf(Object.keys(BUILTIN))(v, f) : id(v, f)) }, { required: ['page', 'use'] });
  await projectTx(req, db => setDefault(db, req.scope.projectId, req.user, page, use));
  res.json({ ok: true });
});
r.patch('/filters/:id', need('task.view'), async (req, res) => {
  const filterId = idParam(req.params.id), change = parse(req.body, SPEC);
  res.json(await projectTx(req, async db => {
    const { old, row } = await updateFilter(db, req.scope.projectId, filterId, req.user, canEdit(req), change);
    if (!old.shared && !row.shared) return row;
    const before = await shown(db, req.scope.projectId, old), after = await shown(db, req.scope.projectId, row);
    if (old.shared !== row.shared) await record(db, req, row, row.shared ? { action: 'share', after } : { action: 'unshare', before });
    else {
      const keys = Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]), part = o => Object.fromEntries(keys.map(k => [k, o[k] ?? null]));
      if (keys.length) await record(db, req, row, { action: 'update', before: part(before), after: part(after) });
    }
    return row;
  }));
});
r.delete('/filters/:id', need('task.view'), async (req, res) => {
  const filterId = idParam(req.params.id);
  await projectTx(req, async db => {
    const row = await removeFilter(db, req.scope.projectId, filterId, req.user, canEdit(req));
    if (row.shared) await record(db, req, row, { action: 'remove', before: await shown(db, req.scope.projectId, row) });
  });
  res.json({ ok: true });
});

export default r;
