// The labels of ONE project, and which tasks carry them.
import { conflict, notFound } from '../utils/http.js';
import { diff } from './logs.js';

export const COLORS = ['gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'pink'];
export const MAX = 20;                                   // on one task

// The labels of task t, as a column of a query
export const TASK_LABELS = `(SELECT coalesce(json_agg(json_build_object('id', l.id, 'name', l.name, 'color', l.color) ORDER BY lower(l.name)), '[]')
  FROM task_labels tl JOIN labels l ON l.project_id = tl.project_id AND l.id = tl.label_id WHERE tl.project_id = t.project_id AND tl.task_id = t.id) AS labels`;

// tasks: how many carry it, archived ones too, because they lose it as well when it is removed
export const listLabels = async (db, projectId) => (await db.query(`SELECT l.id, l.name, l.color,
    (SELECT count(*)::int FROM task_labels x WHERE x.project_id = l.project_id AND x.label_id = l.id) AS tasks
  FROM labels l WHERE l.project_id = $1 ORDER BY lower(l.name)`, [projectId])).rows;

// All tasks of the project at once: Map(task id → its labels)
export const labelsByTask = async (db, projectId) => {
  const rows = (await db.query(`SELECT x.task_id, l.id, l.name, l.color FROM task_labels x JOIN labels l ON l.project_id = x.project_id AND l.id = x.label_id
    WHERE x.project_id = $1 ORDER BY lower(l.name)`, [projectId])).rows;
  return new Map([...Map.groupBy(rows, r => r.task_id)].map(([id, ls]) => [id, ls.map(({ task_id, ...l }) => l)]));
};

const unique = async run => {
  try { return await run(); } catch (e) { throw e.constraint === 'labels_name_key' ? conflict('label_taken') : e; }
};
const load = async (db, projectId, id) => {
  const row = (await db.query('SELECT id, name, color FROM labels WHERE project_id = $1 AND id = $2 FOR UPDATE', [projectId, id])).rows[0];
  if (!row) throw notFound('label_not_found');
  return row;
};
export const createLabel = (db, projectId, { name, color = 'gray' }) => unique(async () => (await db.query(
  'INSERT INTO labels(project_id, name, color) VALUES ($1,$2,$3) RETURNING id, name, color', [projectId, name, color])).rows[0]);
export async function updateLabel(db, projectId, id, fields) {
  const old = await load(db, projectId, id), change = diff(old, fields), row = { ...old, ...fields };
  if (change) await unique(() => db.query('UPDATE labels SET name = $3, color = $4 WHERE project_id = $1 AND id = $2', [projectId, id, row.name, row.color]));
  return { row, change };
}
export async function removeLabel(db, projectId, id) {
  const row = await load(db, projectId, id);
  const tasks = (await db.query('DELETE FROM task_labels WHERE project_id = $1 AND label_id = $2', [projectId, id])).rowCount;
  await db.query('DELETE FROM labels WHERE project_id = $1 AND id = $2', [projectId, id]);
  return { row, tasks };
}

// Locked before the task, in the order a removal takes them, so the two never wait for each other. Renaming goes on meanwhile.
export async function lockLabels(db, projectId, ids) {
  const n = (await db.query('SELECT id FROM labels WHERE project_id = $1 AND id = ANY($2) ORDER BY id FOR KEY SHARE', [projectId, ids])).rowCount;
  if (n !== ids.length) throw notFound('label_not_found');
}
// Replaces the labels of a locked task, or with add: only adds. The labels are locked already.
// → { before, after }: names, for the audit trail; null when nothing changed
export async function setLabels(db, projectId, taskId, ids, { add = false } = {}) {
  const have = async () => (await db.query(`SELECT l.id, l.name FROM task_labels x JOIN labels l ON l.project_id = x.project_id AND l.id = x.label_id
    WHERE x.project_id = $1 AND x.task_id = $2 ORDER BY lower(l.name)`, [projectId, taskId])).rows;
  const old = await have(), gone = add ? [] : old.filter(l => !ids.includes(l.id)).map(l => l.id), fresh = ids.filter(i => !old.some(l => l.id === i));
  if (!gone.length && !fresh.length) return null;
  if (old.length - gone.length + fresh.length > MAX) throw conflict('too_many_labels', { max: MAX });
  await db.query('DELETE FROM task_labels WHERE project_id = $1 AND task_id = $2 AND label_id = ANY($3)', [projectId, taskId, gone]);
  await db.query('INSERT INTO task_labels(project_id, task_id, label_id) SELECT $1, $2, unnest($3::int[])', [projectId, taskId, fresh]);
  return { before: { task_labels: old.map(l => l.name) }, after: { task_labels: (await have()).map(l => l.name) } };
}
