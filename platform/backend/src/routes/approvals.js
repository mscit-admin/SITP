// /api/projects/:projectId/approvals — requests to change tasks (services/requests.js). Behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { need } from '../middleware/scope.js';
import { approve, listRequests, openCount, reject, withdraw } from '../services/requests.js';
import { bad, HttpError, id, idParam, integer, parse, text } from '../utils/http.js';

const r = Router();
const revision = integer(1, 2147483647), MANY = 200;

r.get('/approvals', need('task.view'), async (req, res) => res.json(await listRequests(req)));
r.get('/approvals/count', need('task.view'), async (req, res) => res.json({ open: await openCount(req) }));

r.post('/approvals/:id/approve', need('task.approve'), async (req, res) => {
  const b = parse(req.body, { revision, seen: text(16) }, { required: ['revision'] });
  res.json(await approve(req, idParam(req.params.id), b));
});
r.post('/approvals/:id/reject', need('task.approve'), async (req, res) => {
  const b = parse(req.body, { revision, reason: text(1000) }, { required: ['revision'] });
  res.json(await reject(req, idParam(req.params.id), b));
});

// Several at once: each on its own, with its own result. → { results: [{ id, ok } | { id, error, … }] }
const list = (v, f) => {
  if (!Array.isArray(v) || !v.length || v.length > MANY) throw bad('invalid_field', { field: f });
  return v.map(x => parse(x, { id, revision }, { required: ['id', 'revision'] }));
};
r.post('/approvals/approve', need('task.approve'), async (req, res) => {
  const { requests } = parse(req.body, { requests: list }, { required: ['requests'] }), results = [];
  for (const x of requests) {
    try { results.push({ id: x.id, ...await approve(req, x.id, x) }); } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      results.push({ id: x.id, error: e.code, ...e.extra });
    }
  }
  res.json({ results });
});

r.delete('/approvals/:id', need('task.view'), async (req, res) => res.json(await withdraw(req, idParam(req.params.id))));

export default r;
