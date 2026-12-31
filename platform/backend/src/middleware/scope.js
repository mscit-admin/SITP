// The single gate of project data. Every /api/projects/:projectId route runs behind projectScope, which turns the
// signed-in user and the URL into req.scope; queries take their project_id from req.scope and nowhere else.
// Tenants later: resolve the organisation here and add it to the scope.
import { query, tx } from '../db/pool.js';
import { permissionsOf } from '../services/access.js';
import { chatOf, limited } from '../services/chatrules.js';
import { conflict, forbidden, idParam, notFound } from '../utils/http.js';

export async function projectScope(req, res, next) {
  const projectId = idParam(req.params.projectId);
  const p = (await query(`SELECT p.*, m.role AS my_role, z.access AS my_chat FROM projects p LEFT JOIN chat_users z ON z.user_id = $2
    LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $2 WHERE p.id = $1`, [projectId, req.user.id])).rows[0];
  const role = req.user.is_system_admin ? 'admin' : p?.my_role;
  // the same answer whether the project does not exist or is not theirs
  if (!p || !role) throw notFound('project_not_found');
  const permissions = limited(await permissionsOf(role), await chatOf(req.user, p.my_chat));
  delete p.my_role; delete p.my_chat;
  req.scope = { projectId, project: p, role, permissions, can: perm => permissions.includes(perm) };
  next();
}

export const need = perm => (req, res, next) => {
  if (!req.scope.can(perm)) throw forbidden({ permission: perm });
  next();
};

// Transaction for a change inside the project: an archived project is read-only, also against a concurrent archiving.
export const projectTx = (req, fn) => tx(async db => {
  const { status } = (await db.query('SELECT status FROM projects WHERE id = $1 FOR SHARE', [req.scope.projectId])).rows[0];
  if (status === 'archived') throw conflict('project_archived');
  return fn(db);
});
