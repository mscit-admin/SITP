// Groups, components, tasks, notes and milestones of ONE project. Every statement is bound to projectId (from req.scope), so an
// id of another project behaves like an id that does not exist. test/isolation.test.js checks both.
import { conflict, notFound } from '../utils/http.js';
import { loadCalendars, today } from './calendar.js';
import { TASK_LABELS } from './labels.js';
import { diff } from './logs.js';
import { rollUp } from './progress.js';
import { milestoneSchedule, projectSchedule, taskSchedule } from './schedule.js';

const one = async (db, sql, p) => (await db.query(sql, p)).rows[0];

// projectIds → Map(projectId → { groups, pct, tasks, done }), archived groups / components only when asked for.
export async function trees(db, projectIds, { archived = false } = {}) {
  const live = archived ? '' : 'AND archived_at IS NULL';
  const groups = (await db.query(`SELECT id, project_id, name_ar, name_en, weight, sort, archived_at FROM groups
    WHERE project_id = ANY($1) ${live} ORDER BY sort, id`, [projectIds])).rows;
  const components = (await db.query(`SELECT id, project_id, group_id, name_ar, name_en, weight, sort, archived_at FROM components
    WHERE project_id = ANY($1) ${live} ORDER BY sort, id`, [projectIds])).rows;
  const stats = (await db.query(`SELECT component_id, count(*)::int AS tasks, (count(*) FILTER (WHERE percent = 100))::int AS done,
      (sum(weight * percent) / nullif(sum(weight), 0))::float8 AS pct
    FROM tasks WHERE project_id = ANY($1) AND archived_at IS NULL GROUP BY component_id`, [projectIds])).rows;
  return new Map(projectIds.map(pid => {
    const mine = rows => rows.filter(x => x.project_id === pid).map(({ project_id, ...x }) => x);
    return [pid, rollUp(mine(groups), mine(components), stats)];
  }));
}

export const statusCounts = async (db, projectId) => (await db.query(`SELECT t.test_status, count(*)::int AS n FROM tasks t
    JOIN components c ON c.project_id = t.project_id AND c.id = t.component_id
    JOIN groups g ON g.project_id = c.project_id AND g.id = c.group_id
  WHERE t.project_id = $1 AND t.archived_at IS NULL AND c.archived_at IS NULL AND g.archived_at IS NULL
  GROUP BY 1`, [projectId])).rows.reduce((a, x) => ({ ...a, [x.test_status]: x.n }), {});

// Tasks that count: not archived, nor anything above them. Ends in a WHERE clause; add conditions with AND.
export const LIVE_TASKS = `FROM tasks t JOIN components c ON c.project_id = t.project_id AND c.id = t.component_id
  JOIN groups g ON g.project_id = c.project_id AND g.id = c.group_id JOIN projects p ON p.id = t.project_id
  WHERE t.archived_at IS NULL AND c.archived_at IS NULL AND g.archived_at IS NULL`;

// ---- the levels share one implementation ----
const LEVELS = {
  group: { table: 'groups', label: 'name_ar' },
  component: { table: 'components', label: 'name_ar', parent: 'group', key: 'group_id' },
  task: { table: 'tasks', label: 'title_ar', parent: 'component', key: 'component_id' },
  milestone: { table: 'milestones', label: 'name_ar' },
};

// NO KEY: a new row may still refer to this one meanwhile (a dependency), which would otherwise end in a deadlock.
const load = async (db, projectId, level, id) => {
  const row = await one(db, `SELECT * FROM ${LEVELS[level].table} WHERE project_id = $1 AND id = $2 FOR NO KEY UPDATE`, [projectId, id]);
  if (!row) throw notFound(level + '_not_found');
  return row;
};
export const lockTask = (db, projectId, id) => load(db, projectId, 'task', id);
// The parent chain must exist in this project and not be archived. Rows are locked (shared) against archiving.
async function assertParent(db, projectId, level, id) {
  for (let l = LEVELS[level].parent, pid = id; l; l = LEVELS[l].parent) {
    const row = await one(db, `SELECT * FROM ${LEVELS[l].table} WHERE project_id = $1 AND id = $2 FOR SHARE`, [projectId, pid]);
    if (!row) throw notFound(l + '_not_found');
    if (row.archived_at) throw conflict('parent_archived');
    pid = row[LEVELS[l].key];
  }
}

// Work goes to active managers and members of the project.
async function assertAssignee(db, projectId, userId) {
  if (!(await one(db, `SELECT 1 FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 AND m.user_id = $2
    AND m.role IN ('manager', 'member') AND u.is_active FOR SHARE OF m`, [projectId, userId]))) throw conflict('assignee_not_member');
}

// Column names come from the route's field list (utils/http.js parse), never from the request.
export async function create(db, projectId, level, fields) {
  const { table, key } = LEVELS[level];
  if (key) await assertParent(db, projectId, level, fields[key]);
  if (fields.assignee_id) await assertAssignee(db, projectId, fields.assignee_id);
  const cols = Object.keys(fields);
  return one(db, `INSERT INTO ${table}(project_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING *`,
    [projectId, ...Object.values(fields)]);
}

// → { row, change: { before, after } | null }. version: refuse the edit when the task moved on since it was read.
// prepare(old, fields) → the fields to store: checks the combination and adds what follows from it.
export async function update(db, projectId, level, id, fields, { version, prepare } = {}) {
  const { table, key } = LEVELS[level];
  const old = await load(db, projectId, level, id);
  if (old.archived_at) throw conflict('item_archived');
  if (version !== undefined && version !== old.version) throw conflict('changed_meanwhile');
  if (key) await assertParent(db, projectId, level, fields[key] ?? old[key]);
  if (prepare) fields = prepare(old, fields);
  if (fields.assignee_id && fields.assignee_id !== old.assignee_id) await assertAssignee(db, projectId, fields.assignee_id);
  const change = diff(old, fields);
  if (!change) return { row: old, change };
  const cols = Object.keys(change.after);
  const row = await one(db, `UPDATE ${table} SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}
    ${level === 'task' ? ', version = version + 1, updated_at = now()' : ''} WHERE project_id = $1 AND id = $2 RETURNING *`,
  [projectId, id, ...Object.values(change.after)]);
  return { row, change };
}

// A change of what belongs to a locked task but is stored beside it → the new version
export const touch = async (db, projectId, id) => (await one(db, 'UPDATE tasks SET version = version + 1, updated_at = now() WHERE project_id = $1 AND id = $2 RETURNING version', [projectId, id])).version;

// Nothing is deleted: archiving hides an item (and all below it) from lists and progress, restoring brings it back.
export async function setArchived(db, projectId, level, id, archived) {
  const { table, key } = LEVELS[level];
  const old = await load(db, projectId, level, id);
  if (!!old.archived_at === archived) throw conflict(archived ? 'already_archived' : 'not_archived');
  if (!archived && key) await assertParent(db, projectId, level, old[key]);
  return one(db, `UPDATE ${table} SET archived_at = ${archived ? 'now()' : 'NULL'}
    ${level === 'task' ? ', version = version + 1' : ''} WHERE project_id = $1 AND id = $2 RETURNING *`, [projectId, id]);
}
export const labelOf = (level, row) => row[LEVELS[level].label];

// ---- tasks and notes ----
const TASK_FROM = `FROM tasks t
  JOIN components c ON c.project_id = t.project_id AND c.id = t.component_id
  JOIN groups g ON g.project_id = c.project_id AND g.id = c.group_id`;

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'], TYPES = ['task', 'feature', 'bug', 'improvement'];
export const TEST = ['not_tested', 'passed', 'failed', 'retest'], REVIEW = ['not_reviewed', 'in_review', 'changes_requested', 'approved'];
export const SCHEDULE = ['open', 'overdue', 'at_risk', 'on_track', 'no_date', 'done'];     // open: everything but done
// "ERP-125", "erp-125" or "125", also in Arabic digits → 125; null: not a number of this project
export const numberOf = search => { const m = /^(?:(.+)-)?(\d{1,9})$/.exec(search.replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660)); return m && { prefix: m[1], n: Number(m[2]) }; };
export function numberIn(search, code) {
  const { prefix, n } = numberOf(search) ?? {};
  return n !== undefined && (prefix === undefined || prefix.toUpperCase() === code) ? n : null;
}

export async function listTasks(db, projectId, { number, componentId, groupId, search, code, testStatus, reviewStatus, priority, type, labelId, assigneeId, schedule, archived, sort, limit, offset }) {
  const cals = await loadCalendars(db, [projectId]), day = today(), calOf = t => cals.of(projectId, t.assignee_id);
  const where = ['t.project_id = $1'], p = [projectId];
  const add = (sql, v) => { p.push(v); where.push(sql.replaceAll('?', '$' + p.length)); };
  if (number) add('t.number = ?', number);
  if (componentId) add('t.component_id = ?', componentId);
  if (groupId) add('c.group_id = ?', groupId);
  if (testStatus) add('t.test_status = ?', testStatus);
  if (reviewStatus) add('t.review_status = ?', reviewStatus);
  if (priority) add('t.priority = ?', priority);
  if (type) add('t.type = ?', type);
  if (labelId) add('EXISTS (SELECT 1 FROM task_labels f WHERE f.project_id = t.project_id AND f.task_id = t.id AND f.label_id = ?)', labelId);
  if (assigneeId) add('t.assignee_id = ?', assigneeId);
  if (assigneeId === 0) where.push('t.assignee_id IS NULL');
  // the state is computed in one place (services/schedule.js), so it is a filter on ids here
  if (schedule) add('t.id = ANY(?)', (await liveTasks(db, [projectId])).filter(t => { const { state } = taskSchedule(t, calOf(t), day); return schedule === 'open' ? state !== 'done' : state === schedule; }).map(t => t.id));
  if (search) add(`(t.title_ar ILIKE ? OR t.title_en ILIKE ? OR t.number = ${numberIn(search, code) ?? 0})`, '%' + search.replace(/[\\%_]/g, '\\$&') + '%');   // numbers start at 1
  if (!archived) where.push('t.archived_at IS NULL AND c.archived_at IS NULL AND g.archived_at IS NULL');
  // whose days the schedule counts, where these are not the organisation's
  const daysOff = t => { const by = cals.whose(projectId, t.assignee_id); return by && { days_off: { by, weekend: cals.days(projectId, t.assignee_id).weekend } }; };
  const cond = where.join(' AND ');
  const total = (await one(db, `SELECT count(*)::int AS n ${TASK_FROM} WHERE ${cond}`, p)).n;
  const rows = (await db.query(`SELECT t.*, c.name_ar AS component_ar, c.name_en AS component_en,
      (SELECT full_name FROM users u WHERE u.id = t.assignee_id) AS assignee_name,
      (SELECT coalesce(json_agg(json_build_object('id', b.id, 'title_ar', b.title_ar, 'title_en', b.title_en) ORDER BY b.id), '[]')
        FROM task_dependencies d JOIN tasks b ON b.project_id = d.project_id AND b.id = d.depends_on_id AND b.archived_at IS NULL
          JOIN components bc ON bc.project_id = b.project_id AND bc.id = b.component_id AND bc.archived_at IS NULL
          JOIN groups bg ON bg.project_id = bc.project_id AND bg.id = bc.group_id AND bg.archived_at IS NULL
        WHERE d.project_id = t.project_id AND d.task_id = t.id) AS depends_on, ${TASK_LABELS},
      (SELECT count(*)::int FROM task_notes n WHERE n.project_id = t.project_id AND n.task_id = t.id) AS notes
    ${TASK_FROM} WHERE ${cond} ORDER BY ${sort === 'priority' ? 'array_position($' + (p.length + 3) + '::text[], t.priority), t.planned_due NULLS LAST, t.id' : 'g.sort, g.id, c.sort, c.id, t.sort, t.id'}
    LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, limit, offset, ...(sort === 'priority' ? [PRIORITIES] : [])])).rows;
  return { total, tasks: rows.map(t => ({ ...t, schedule: taskSchedule(t, calOf(t), day), ...daysOff(t) })) };
}
const liveTasks = async (db, projectIds) => (await db.query(`SELECT t.id, t.project_id, t.component_id, t.weight, t.percent, t.planned_start, t.planned_due,
    t.actual_start, t.actual_done, t.assignee_id, t.effort_hours, t.title_ar, t.title_en ${LIVE_TASKS} AND t.project_id = ANY($1)`, [projectIds])).rows;

// ---- time ----
// Several projects with the same few statements as one. → Map(projectId → { tree, counts, milestones, states: [{ t, s }], … as
// projectSchedule() }). curve: false leaves out the points of the curve, which are most of the work. cals: when already loaded.
export async function schedulesOf(db, projects, { curve = true, cals } = {}) {
  const ids = projects.map(p => p.id), day = today(), all = await trees(db, ids);
  cals ??= await loadCalendars(db, ids);
  const by = async sql => { const m = Map.groupBy((await db.query(sql, [ids])).rows, r => r.project_id); return id => m.get(id) ?? []; };
  const tasksBy = Map.groupBy(await liveTasks(db, ids), t => t.project_id);
  const snapshots = await by('SELECT project_id, day, pct FROM project_snapshots WHERE project_id = ANY($1) ORDER BY day');
  const milestones = await by('SELECT project_id, id, name_ar, name_en, due_date, done_date FROM milestones WHERE project_id = ANY($1) AND archived_at IS NULL ORDER BY due_date, id');
  return new Map(projects.map(project => {
    const cal = cals.of(project.id), calOf = t => cals.of(project.id, t.assignee_id);
    const tree = all.get(project.id), tasks = tasksBy.get(project.id) ?? [], states = tasks.map(t => ({ t, s: taskSchedule(t, calOf(t), day) })), counts = {};
    for (const { s } of states) counts[s.state] = (counts[s.state] ?? 0) + 1;
    return [project.id, { ...projectSchedule({ project, tree, tasks, snapshots: snapshots(project.id).map(({ project_id, ...s }) => s), cal, calOf, day, curve }), tree, states, counts,
      milestones: milestones(project.id).map(({ project_id, ...m }) => ({ ...m, schedule: milestoneSchedule(m, cal, day) })) }];
  }));
}

export async function scheduleOf(db, project) {
  const { tree, states, milestones, ...schedule } = (await schedulesOf(db, [project])).get(project.id);
  const names = new Map((await db.query('SELECT u.id, u.full_name FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1', [project.id])).rows.map(u => [u.id, u.full_name]));
  const attention = states.filter(x => ['overdue', 'at_risk'].includes(x.s.state))
    .sort((a, b) => b.s.late - a.s.late || (a.t.planned_due < b.t.planned_due ? -1 : 1)).slice(0, 8)
    .map(({ t, s }) => ({ id: t.id, component_id: t.component_id, title_ar: t.title_ar, title_en: t.title_en, percent: t.percent, planned_due: t.planned_due, assignee_name: names.get(t.assignee_id) ?? null, schedule: s }));
  return { ...schedule, attention, effort: effortOf(states.map(x => x.t)), milestones };
}

// Estimated hours: all, and what is left of them. missing: open tasks without an estimate, which neither figure covers.
const effortOf = tasks => {
  const known = tasks.filter(t => t.effort_hours !== null), sum = f => Math.round(known.reduce((a, t) => a + f(t), 0) * 10) / 10;
  return { total: sum(t => t.effort_hours), left: sum(t => t.effort_hours * (1 - t.percent / 100)), missing: tasks.filter(t => t.effort_hours === null && t.percent < 100).length };
};

// Overdue tasks per project, for the project list.
export async function overdueCounts(db, projectIds) {
  // overdue ⇔ a working day has passed since the due date ⇔ due before the last working day, of the person where theirs differ
  const cals = await loadCalendars(db, projectIds), day = today(), last = (p, u) => cals.of(p, u).lastWorkingDay(day);
  const own = projectIds.flatMap(p => [...cals.people(p).keys()].map(u => [p, u, last(p, u)])), column = i => own.map(x => x[i]);
  return new Map((await db.query(`SELECT t.project_id, count(*)::int AS n ${LIVE_TASKS.replace('WHERE', `JOIN unnest($1::int[], $2::date[]) AS d(project_id, last) ON d.project_id = t.project_id
      LEFT JOIN unnest($3::int[], $4::int[], $5::date[]) AS o(project_id, user_id, last) ON o.project_id = t.project_id AND o.user_id = t.assignee_id WHERE`)}
    AND t.project_id = ANY($1) AND t.percent < 100 AND t.planned_due < coalesce(o.last, d.last)
    GROUP BY t.project_id`, [projectIds, projectIds.map(p => last(p)), column(0), column(1), column(2)])).rows.map(r => [r.project_id, r.n]));
}

// Before a person leaves the project or stops working in it. → the tasks taken from them: [{ id, open }]
export const unassign = async (db, projectId, userId) => (await db.query(`UPDATE tasks SET assignee_id = NULL, version = version + 1
  WHERE project_id = $1 AND assignee_id = $2 RETURNING id, percent < 100 AND archived_at IS NULL AS open`, [projectId, userId])).rows;

export async function listNotes(db, projectId, taskId) {
  if (!(await one(db, 'SELECT 1 FROM tasks WHERE project_id = $1 AND id = $2', [projectId, taskId]))) throw notFound('task_not_found');
  return (await db.query('SELECT id, text, by_id, by_name, at FROM task_notes WHERE project_id = $1 AND task_id = $2 ORDER BY id DESC',
    [projectId, taskId])).rows;
}
export async function addNote(db, projectId, taskId, user, text) {
  const task = await load(db, projectId, 'task', taskId);
  if (task.archived_at) throw conflict('item_archived');
  await assertParent(db, projectId, 'task', task.component_id);
  const note = await one(db, `INSERT INTO task_notes(project_id, task_id, text, by_id, by_name) VALUES ($1,$2,$3,$4,$5)
    RETURNING id, text, by_id, by_name, at`, [projectId, taskId, text, user.id, user.full_name]);
  return { task, note };
}
