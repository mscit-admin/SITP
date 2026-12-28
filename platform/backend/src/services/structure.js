// Groups, components, tasks and notes of ONE project. Every statement is bound to projectId (from req.scope), so an
// id of another project behaves like an id that does not exist. test/isolation.test.js checks both.
import { conflict, notFound } from '../utils/http.js';
import { diff } from './logs.js';
import { rollUp } from './progress.js';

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

// ---- the three levels share one implementation ----
const LEVELS = {
  group: { table: 'groups', label: 'name_ar' },
  component: { table: 'components', label: 'name_ar', parent: 'group', key: 'group_id' },
  task: { table: 'tasks', label: 'title_ar', parent: 'component', key: 'component_id' },
};

const load = async (db, projectId, level, id) => {
  const row = await one(db, `SELECT * FROM ${LEVELS[level].table} WHERE project_id = $1 AND id = $2 FOR UPDATE`, [projectId, id]);
  if (!row) throw notFound(level + '_not_found');
  return row;
};
// The parent chain must exist in this project and not be archived. Rows are locked (shared) against archiving.
async function assertParent(db, projectId, level, id) {
  for (let l = LEVELS[level].parent, pid = id; l; l = LEVELS[l].parent) {
    const row = await one(db, `SELECT * FROM ${LEVELS[l].table} WHERE project_id = $1 AND id = $2 FOR SHARE`, [projectId, pid]);
    if (!row) throw notFound(l + '_not_found');
    if (row.archived_at) throw conflict('parent_archived');
    pid = row[LEVELS[l].key];
  }
}

// Column names come from the route's field list (utils/http.js parse), never from the request.
export async function create(db, projectId, level, fields) {
  const { table, key } = LEVELS[level];
  if (key) await assertParent(db, projectId, level, fields[key]);
  const cols = Object.keys(fields);
  return one(db, `INSERT INTO ${table}(project_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING *`,
    [projectId, ...Object.values(fields)]);
}

// → { row, change: { before, after } | null }. version: refuse the edit when the task moved on since it was read.
export async function update(db, projectId, level, id, fields, { version, check } = {}) {
  const { table, key } = LEVELS[level];
  const old = await load(db, projectId, level, id);
  if (old.archived_at) throw conflict('item_archived');
  if (version !== undefined && version !== old.version) throw conflict('changed_meanwhile');
  if (key) await assertParent(db, projectId, level, fields[key] ?? old[key]);
  check?.({ ...old, ...fields });
  const change = diff(old, fields);
  if (!change) return { row: old, change };
  const cols = Object.keys(change.after);
  const row = await one(db, `UPDATE ${table} SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}
    ${level === 'task' ? ', version = version + 1, updated_at = now()' : ''} WHERE project_id = $1 AND id = $2 RETURNING *`,
  [projectId, id, ...Object.values(change.after)]);
  return { row, change };
}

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

export async function listTasks(db, projectId, { componentId, groupId, search, testStatus, reviewStatus, archived, limit, offset }) {
  const where = ['t.project_id = $1'], p = [projectId];
  const add = (sql, v) => { p.push(v); where.push(sql.replaceAll('?', '$' + p.length)); };
  if (componentId) add('t.component_id = ?', componentId);
  if (groupId) add('c.group_id = ?', groupId);
  if (testStatus) add('t.test_status = ?', testStatus);
  if (reviewStatus) add('t.review_status = ?', reviewStatus);
  if (search) add('(t.title_ar ILIKE ? OR t.title_en ILIKE ?)', '%' + search.replace(/[\\%_]/g, '\\$&') + '%');
  if (!archived) where.push('t.archived_at IS NULL AND c.archived_at IS NULL AND g.archived_at IS NULL');
  const cond = where.join(' AND ');
  const total = (await one(db, `SELECT count(*)::int AS n ${TASK_FROM} WHERE ${cond}`, p)).n;
  const rows = (await db.query(`SELECT t.*, c.name_ar AS component_ar, c.name_en AS component_en,
      (SELECT count(*)::int FROM task_notes n WHERE n.project_id = t.project_id AND n.task_id = t.id) AS notes
    ${TASK_FROM} WHERE ${cond} ORDER BY g.sort, g.id, c.sort, c.id, t.sort, t.id
    LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, limit, offset])).rows;
  return { total, tasks: rows };
}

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
