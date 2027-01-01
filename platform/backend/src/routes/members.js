// /api/projects/:projectId/members — a project may have several managers, a user several projects.
// Managers handle members, observers and clients; only system administrators appoint or remove managers.
// addMember, setRole and removeMember also serve the user's page (routes/users.js): they need req.scope and nothing else.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { permissionsOf, ROLES } from '../services/access.js';
import { audit } from '../services/logs.js';
import { FOUND, search, SHOWN } from '../services/people.js';
import { leaveProject } from '../services/groups.js';
import { unassign } from '../services/structure.js';
import { newsTx } from '../services/watch.js';
import { forbidden, id, idParam, notFound, oneOf, parse, str } from '../utils/http.js';

const r = Router();
// Nobody gives, changes or takes away a role that may do more than they may themselves, nor touches their own membership:
// whoever holds members.manage cannot gain rights through it, however the permissions are set.
export async function mayHandle(req, userId, ...roles) {
  if (roles.includes('manager') && !req.scope.can('managers.appoint')) throw forbidden({ permission: 'managers.appoint' });
  if (req.scope.role === 'admin') return;
  if (userId === req.user.id) throw forbidden({ reason: 'own_membership' });
  for (const role of roles) if (!(await permissionsOf(role)).every(req.scope.can)) throw forbidden({ reason: 'role_above_own' });
}

r.get('/', need('task.view'), async (req, res) => {
  res.json({ members: (await query(`SELECT u.id AS user_id, u.username, u.full_name, u.is_active, m.role, m.added_at
    FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1
    ORDER BY array_position(ARRAY['manager','member','observer','client'], m.role), u.full_name`, [req.scope.projectId])).rows });
});

// People who can be added: names only, and only for a typed search (not a list of all accounts).
r.get('/candidates', need('members.manage'), async (req, res) => {
  const q = str(req.query.q, 60);
  if (q.length < 2) return res.json({ users: [] });
  res.json({ users: (await query(`SELECT ${SHOWN('u')} FROM users u
    WHERE is_active AND ${FOUND('u', '$2')}
      AND NOT EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = $1 AND m.user_id = u.id)
    ORDER BY u.full_name, u.id LIMIT 10`, [req.scope.projectId, search(q)])).rows });
});

const lockMember = async (db, req, userId) => {
  const m = (await db.query(`SELECT m.role, u.username FROM project_members m JOIN users u ON u.id = m.user_id
    WHERE m.project_id = $1 AND m.user_id = $2 FOR UPDATE OF m`, [req.scope.projectId, userId])).rows[0];
  if (!m) throw notFound('member_not_found');
  return m;
};
const record = (db, req, action, userId, label, change) =>
  audit(db, req, { projectId: req.scope.projectId, action, entity: 'member', entityId: userId, label, ...change });

export async function addMember(req, userId, role) {
  await mayHandle(req, userId, role);
  await projectTx(req, db => enrol(db, req, userId, role));
}
// The change itself, for a caller that has asked mayHandle and is inside projectTx (routes/userimport.js).
export async function enrol(db, req, userId, role) {
  const u = (await db.query('SELECT id, username FROM users WHERE id = $1 AND is_active', [userId])).rows[0];
  if (!u) throw notFound('user_not_found');
  await db.query('INSERT INTO project_members(project_id, user_id, role) VALUES ($1,$2,$3)', [req.scope.projectId, u.id, role]);
  await record(db, req, 'create', u.id, u.username, { after: { role } });
}
// Tasks without an assignee now: the followers of the open ones hear of it, the person who leaves does not.
async function takeTasks(db, news, projectId, userId, by) {
  const taken = await unassign(db, projectId, userId);
  await news.changed(taken.filter(t => t.open).map(t => ({ task: t.id, change: { after: { assignee_id: null } } })), { id: by, skip: [userId] });
  return taken.length;
}
export const setRole = (req, userId, role) => newsTx(req, async (db, news) => {
  const m = await lockMember(db, req, userId);
  await mayHandle(req, userId, m.role, role);
  if (m.role === role) return;
  const n = ['manager', 'member'].includes(role) ? 0 : await takeTasks(db, news, req.scope.projectId, userId, req.user.id);
  await db.query('UPDATE project_members SET role = $3 WHERE project_id = $1 AND user_id = $2', [req.scope.projectId, userId, role]);
  await record(db, req, 'update', userId, m.username, { before: { role: m.role }, after: { role, ...(n ? { unassigned_tasks: n } : {}) } });
});
export const removeMember = (req, userId) => newsTx(req, async (db, news) => {
  const m = await lockMember(db, req, userId);
  await mayHandle(req, userId, m.role);
  const n = await takeTasks(db, news, req.scope.projectId, userId, req.user.id);
  await leaveProject(db, req.scope.projectId, userId);
  await db.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [req.scope.projectId, userId]);
  await record(db, req, 'remove', userId, m.username, { before: { role: m.role, ...(n ? { unassigned_tasks: n } : {}) } });
});

export const role = oneOf(ROLES);
r.post('/', need('members.manage'), async (req, res) => {
  const b = parse(req.body, { user_id: id, role }, { required: ['user_id', 'role'] });
  await addMember(req, b.user_id, b.role);
  res.status(201).json({ ok: true });
});
r.patch('/:userId', need('members.manage'), async (req, res) => {
  await setRole(req, idParam(req.params.userId), parse(req.body, { role }, { required: ['role'] }).role);
  res.json({ ok: true });
});
r.delete('/:userId', need('members.manage'), async (req, res) => {
  await removeMember(req, idParam(req.params.userId));
  res.json({ ok: true });
});

export default r;
