// /api/projects/:projectId/members — a project may have several managers, a user several projects.
// Managers handle members, observers and clients; only system administrators appoint or remove managers.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { ROLES } from '../services/access.js';
import { audit } from '../services/logs.js';
import { unassign } from '../services/structure.js';
import { forbidden, id, idParam, notFound, oneOf, parse, str } from '../utils/http.js';

const r = Router();
const mayHandle = (req, ...roles) => {
  if (roles.includes('manager') && !req.scope.can('managers.appoint')) throw forbidden({ permission: 'managers.appoint' });
};

r.get('/', need('task.view'), async (req, res) => {
  res.json({ members: (await query(`SELECT u.id AS user_id, u.username, u.full_name, u.is_active, m.role, m.added_at
    FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1
    ORDER BY array_position(ARRAY['manager','member','observer','client'], m.role), u.full_name`, [req.scope.projectId])).rows });
});

// People who can be added: names only, and only for a typed search (not a list of all accounts).
r.get('/candidates', need('members.manage'), async (req, res) => {
  const q = str(req.query.q, 60);
  if (q.length < 2) return res.json({ users: [] });
  res.json({ users: (await query(`SELECT id, username, full_name FROM users u
    WHERE is_active AND (username ILIKE $2 OR full_name ILIKE $2)
      AND NOT EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = $1 AND m.user_id = u.id)
    ORDER BY full_name LIMIT 10`, [req.scope.projectId, '%' + q.replace(/[\\%_]/g, '\\$&') + '%'])).rows });
});

const role = oneOf(ROLES);
r.post('/', need('members.manage'), async (req, res) => {
  const b = parse(req.body, { user_id: id, role }, { required: ['user_id', 'role'] });
  mayHandle(req, b.role);
  await projectTx(req, async db => {
    const u = (await db.query('SELECT id, username FROM users WHERE id = $1 AND is_active', [b.user_id])).rows[0];
    if (!u) throw notFound('user_not_found');
    await db.query('INSERT INTO project_members(project_id, user_id, role) VALUES ($1,$2,$3)', [req.scope.projectId, u.id, b.role]);
    await audit(db, req, { projectId: req.scope.projectId, action: 'create', entity: 'member', entityId: u.id, label: u.username, after: { role: b.role } });
  });
  res.status(201).json({ ok: true });
});

const lockMember = async (db, req, userId) => {
  const m = (await db.query(`SELECT m.role, u.username FROM project_members m JOIN users u ON u.id = m.user_id
    WHERE m.project_id = $1 AND m.user_id = $2 FOR UPDATE OF m`, [req.scope.projectId, userId])).rows[0];
  if (!m) throw notFound('member_not_found');
  return m;
};
r.patch('/:userId', need('members.manage'), async (req, res) => {
  const userId = idParam(req.params.userId), b = parse(req.body, { role }, { required: ['role'] });
  await projectTx(req, async db => {
    const m = await lockMember(db, req, userId);
    mayHandle(req, m.role, b.role);
    if (m.role === b.role) return;
    const n = ['manager', 'member'].includes(b.role) ? 0 : await unassign(db, req.scope.projectId, userId);
    await db.query('UPDATE project_members SET role = $3 WHERE project_id = $1 AND user_id = $2', [req.scope.projectId, userId, b.role]);
    await audit(db, req, { projectId: req.scope.projectId, action: 'update', entity: 'member', entityId: userId, label: m.username, before: { role: m.role }, after: { ...b, ...(n ? { unassigned_tasks: n } : {}) } });
  });
  res.json({ ok: true });
});
r.delete('/:userId', need('members.manage'), async (req, res) => {
  const userId = idParam(req.params.userId);
  await projectTx(req, async db => {
    const m = await lockMember(db, req, userId);
    mayHandle(req, m.role);
    const n = await unassign(db, req.scope.projectId, userId);
    await db.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [req.scope.projectId, userId]);
    await audit(db, req, { projectId: req.scope.projectId, action: 'remove', entity: 'member', entityId: userId, label: m.username, before: { role: m.role, ...(n ? { unassigned_tasks: n } : {}) } });
  });
  res.json({ ok: true });
});

export default r;
