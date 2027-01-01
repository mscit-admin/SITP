// Who may do what inside a project. This file and middleware/scope.js are the only places that decide access.
// Administrators change the cells of DEFAULTS (settings key `permissions`, routes/permissions.js); the rest is fixed.
import { query } from '../db/pool.js';
import { getSettings } from './settings.js';

export const ROLES = ['manager', 'member', 'observer', 'client'];
const VIEW = ['project.view', 'task.view'];
const CHANGEABLE = ['task.progress', 'task.progress.any', 'task.approve', 'structure.edit', 'time.set', 'members.manage', 'members.invite', 'project.manage', 'report.export', 'audit.view', 'chat.use', 'chat.post', 'channels.manage'];
// managers.appoint: only system administrators appoint or remove managers (routes/members.js).
export const PERMISSIONS = [...VIEW, ...CHANGEABLE, 'managers.appoint'];

const PROJECT_PERMS = {
  // an invitation makes an account on the platform, so administrators decide whether managers may do that
  manager: [...VIEW, ...CHANGEABLE.filter(p => p !== 'members.invite')],
  member: [...VIEW, 'task.progress', 'chat.use', 'chat.post'],   // progress of the tasks assigned to them; notes on every task
  observer: [...VIEW, 'report.export', 'chat.use', 'chat.post'],
  client: ['project.view'],           // overall progress per group only: no components, tasks, notes or members
};
// Work is assigned to managers and members only, so an observer reads and nothing more. A client stays as it is.
const MAY_CHANGE = { manager: CHANGEABLE, member: CHANGEABLE, observer: ['report.export', 'audit.view', 'chat.use', 'chat.post'], client: [] };
// Without the second one the first is half a right (approving only one's own tasks) or a way around it (assigning
// any task to oneself in order to change its progress).
export const NEEDS = { 'task.progress.any': 'task.progress', 'task.approve': 'task.progress.any', 'structure.edit': 'task.progress.any', 'chat.post': 'chat.use', 'channels.manage': 'chat.use', 'members.invite': 'members.manage' };

export const cell = (role, perm) => `${role}:${perm}`;
export const byDefault = (role, perm) => PROJECT_PERMS[role].includes(perm);
export const DEFAULTS = Object.fromEntries(ROLES.flatMap(r => MAY_CHANGE[r].map(p => [cell(r, p), byDefault(r, p)])));

// The limits hold here too, whatever is stored: only cells of DEFAULTS are read, and a permission counts only with what it needs.
export async function permissionsOf(role) {
  if (role === 'admin') return PERMISSIONS;
  if (!ROLES.includes(role)) return [];
  const set = await getSettings('permissions', DEFAULTS);
  const has = p => (cell(role, p) in DEFAULTS ? set[cell(role, p)] === true : byDefault(role, p)) && (!NEEDS[p] || has(NEEDS[p]));
  return PERMISSIONS.filter(has);
}

// The roles that have it now, for a query about many people at once. System administrators have every permission besides.
export async function rolesWith(permission) {
  const out = [];
  for (const r of ROLES) if ((await permissionsOf(r)).includes(permission)) out.push(r);
  return out;
}

// The projects in which a person has a permission now, each with their role; what has been archived is left out.
export const projectsWith = async (user, permission) => (await query(`SELECT p.*, CASE WHEN $2 THEN 'admin' ELSE m.role END AS role FROM projects p
  LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $1
  WHERE p.status <> 'archived' AND ($2 OR m.role = ANY($3)) ORDER BY p.created_at DESC, p.id DESC`, [user.id, user.is_system_admin, await rolesWith(permission)])).rows;
