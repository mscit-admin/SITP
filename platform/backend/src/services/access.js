// Who may do what inside a project. This file and middleware/scope.js are the only places that decide access.
export const ROLES = ['manager', 'member', 'observer', 'client'];

const VIEW = ['project.view', 'task.view'];
const PROJECT_PERMS = {
  // Only system administrators appoint or remove managers (routes/members.js).
  manager: [...VIEW, 'project.manage', 'members.manage', 'structure.edit', 'task.progress', 'task.progress.any', 'task.approve', 'time.set', 'audit.view'],
  member: [...VIEW, 'task.progress'],   // progress of the tasks assigned to them; notes on every task
  observer: VIEW,
  client: ['project.view'],           // overall progress per group only: no components, tasks, notes or members
};
const ALL = [...PROJECT_PERMS.manager, 'managers.appoint'];

export const permissionsOf = role => (role === 'admin' ? ALL : PROJECT_PERMS[role] ?? []);
