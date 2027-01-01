import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { requireAdmin } from '../middleware/auth.js';
import { need, projectScope } from '../middleware/scope.js';
import { auditPage } from '../services/auditlog.js';
import { copyProject } from '../services/copy.js';
import { audit, diff } from '../services/logs.js';
import { overdueCounts, statusCounts, trees } from '../services/structure.js';
import { bad, bool, conflict, date, id, oneOf, parse, text } from '../utils/http.js';
import absences from './absences.js';
import approvals from './approvals.js';
import attachments from './attachments.js';
import channels from './channels.js';
import checklist from './checklist.js';
import filters from './filters.js';
import labelRoutes from './labels.js';
import members from './members.js';
import report from './report.js';
import structure from './structure.js';
import watch from './watch.js';
import workingDays from './workingdays.js';

const r = Router();
const STATUS = ['planning', 'active', 'on_hold', 'done', 'archived'];
const LABELS = ['group', 'component', 'task'].flatMap(l => [l + '_ar', l + '_en']);

const labels = (v, f) => {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(k => !LABELS.includes(k))) throw bad('invalid_field', { field: f });
  // an empty name means "use the standard one"
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, text(40)(x, f)]).filter(([, x]) => x));
};
const code = (v, f) => {
  const c = text(20, { required: true })(v, f).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]+$/.test(c)) throw bad('invalid_code_format');
  return c;
};
const SPEC = { code, name_ar: text(200, { required: true }), name_en: text(200, { required: true }), description: text(5000),
  status: oneOf(STATUS), start_date: date, due_date: date, labels, approval_required: bool };
const checkDates = p => { if (p.start_date && p.due_date && p.due_date < p.start_date) throw bad('due_before_start'); };

// The caller's own projects (all of them for a system administrator), each with its overall progress.
r.get('/', async (req, res) => {
  const rows = (await query(`SELECT p.*, m.role FROM projects p
    LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $1
    WHERE $2 OR m.user_id IS NOT NULL ORDER BY (p.status = 'archived'), p.created_at DESC, p.id DESC`,
  [req.user.id, req.user.is_system_admin])).rows;
  const ids = rows.map(p => p.id), t = await trees({ query }, ids), late = await overdueCounts({ query }, ids);
  res.json({ projects: rows.map(p => ({ ...p, role: req.user.is_system_admin ? 'admin' : p.role, pct: t.get(p.id).pct,
    ...(p.role === 'client' && !req.user.is_system_admin ? {} : { tasks: t.get(p.id).tasks, done: t.get(p.id).done, overdue: late.get(p.id) ?? 0 }) })) });
});

r.post('/', requireAdmin, async (req, res) => {
  const { manager_ids: managers = [], ...fields } = parse(req.body, { ...SPEC, manager_ids: (v, f) => {
    if (!Array.isArray(v) || v.length > 20) throw bad('invalid_field', { field: f });
    return [...new Set(v.map(x => id(x, f)))];
  } }, { required: ['code', 'name_ar', 'name_en'] });
  checkDates(fields);
  const p = await tx(async db => {
    const cols = Object.keys(fields);
    const row = (await db.query(`INSERT INTO projects(${cols.join(', ')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING *`,
      Object.values(fields))).rows[0];
    const added = (await db.query(`INSERT INTO project_members(project_id, user_id, role)
      SELECT $1, id, 'manager' FROM users WHERE id = ANY($2) AND is_active
      RETURNING (SELECT username FROM users WHERE id = user_id)`, [row.id, managers])).rows.map(x => x.username);
    if (added.length !== managers.length) throw bad('user_not_found');
    await audit(db, req, { projectId: row.id, action: 'create', entity: 'project', entityId: row.id, label: row.name_ar, after: { ...fields, managers: added } });
    return row;
  });
  res.status(201).json(p);
});

// ---- one project ----
const scoped = Router({ mergeParams: true });
scoped.use(projectScope);

scoped.get('/', async (req, res) => {
  const { projectId, project, role, permissions } = req.scope;
  const showArchived = req.query.archived === '1' && req.scope.can('structure.edit');
  const tree = (await trees({ query }, [projectId], { archived: showArchived })).get(projectId);
  if (!req.scope.can('task.view')) {
    const { description, ...p } = project;
    return res.json({ project: p, role, permissions, pct: tree.pct,
      groups: tree.groups.map(g => ({ id: g.id, name_ar: g.name_ar, name_en: g.name_en, pct: g.pct })) });
  }
  res.json({ project, role, permissions, ...tree, test_counts: await statusCounts({ query }, projectId) });
});

// Not projectTx: this is also how an archived project is brought back (a status change, nothing else).
scoped.patch('/', need('project.manage'), async (req, res) => {
  const fields = parse(req.body, SPEC);
  res.json(await tx(async db => {
    const old = (await db.query('SELECT * FROM projects WHERE id = $1 FOR UPDATE', [req.scope.projectId])).rows[0];
    const change = diff(old, fields);
    if (!change) return old;
    if (old.status === 'archived' && Object.keys(change.after).some(k => k !== 'status')) throw conflict('project_archived');
    checkDates({ ...old, ...fields });
    const cols = Object.keys(change.after);
    const row = (await db.query(`UPDATE projects SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [old.id, ...Object.values(change.after)])).rows[0];
    await audit(db, req, { projectId: old.id, action: 'update', entity: 'project', entityId: old.id, label: row.name_ar, ...change });
    return row;
  }));
});

// A new project from this one, which may be an archived one. What is not said is taken along or not as on the form.
const TAKE = { dates: true, members: false, assignees: false, labels: true, columns: true, checklists: true, milestones: true };
const { code: newCode, name_ar, name_en, start_date } = SPEC;
scoped.post('/copy', requireAdmin, async (req, res) => {
  const { dates, members: people, assignees, labels: tags, columns, checklists, milestones, ...fields } = { ...TAKE, ...parse(req.body,
    { code: newCode, name_ar, name_en, start_date, ...Object.fromEntries(Object.keys(TAKE).map(k => [k, bool])) }, { required: ['code', 'name_ar', 'name_en'] }) };
  if (assignees && !people) throw bad('invalid_field', { field: 'assignees' });              // only members can have tasks
  res.status(201).json(await tx(db => copyProject(db, req, req.scope.projectId, fields, { dates, members: people, assignees, labels: tags, columns, checklists, milestones })));
});

scoped.get('/audit', need('audit.view'), async (req, res) => res.json(await auditPage(req.query, req.scope.projectId)));
scoped.use('/members', members);
scoped.use(labelRoutes, filters, checklist, attachments, channels, watch, report, approvals, workingDays, absences);
scoped.use(structure);
r.use('/:projectId', scoped);

export default r;
