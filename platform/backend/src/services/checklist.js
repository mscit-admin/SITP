// The checklist of a task. Each change locks the task first, so the order and the limit hold when several people work on it.
import { conflict, notFound } from '../utils/http.js';

export const MAX_ITEMS = 100;

const LIST = `SELECT i.id, i.text, i.sort, i.done_at, i.done_by, u.full_name AS done_by_name
  FROM checklist_items i LEFT JOIN users u ON u.id = i.done_by WHERE i.project_id = $1 AND i.task_id = $2 ORDER BY i.sort, i.id`;
const listed = async (db, projectId, taskId) => (await db.query(LIST, [projectId, taskId])).rows;
const pick = (items, id) => items.find(x => x.id === id) ?? (() => { throw notFound('checklist_item_not_found'); })();
const shown = ({ sort, ...x }) => x;

export async function listItems(db, projectId, taskId) {
  if (!(await db.query('SELECT 1 FROM tasks WHERE project_id = $1 AND id = $2', [projectId, taskId])).rows[0]) throw notFound('task_not_found');
  return (await listed(db, projectId, taskId)).map(shown);
}

// The task, locked, with nothing archived from it upwards. allow(task) throws when the person may not change its checklist.
export async function openTask(db, projectId, taskId, allow) {
  const row = async (sql, id) => (await db.query(sql, [projectId, id])).rows[0];
  const task = await row('SELECT id, title_ar, assignee_id, component_id, archived_at FROM tasks WHERE project_id = $1 AND id = $2 FOR NO KEY UPDATE', taskId);
  if (!task) throw notFound('task_not_found');
  allow(task);
  if (task.archived_at) throw conflict('item_archived');
  const component = await row('SELECT group_id, archived_at FROM components WHERE project_id = $1 AND id = $2 FOR SHARE', task.component_id);
  const group = await row('SELECT archived_at FROM groups WHERE project_id = $1 AND id = $2 FOR SHARE', component.group_id);
  if (component.archived_at || group.archived_at) throw conflict('parent_archived');
  return task;
}

export async function addItem(db, projectId, taskId, text) {
  const { n, last } = (await db.query('SELECT count(*)::int AS n, max(sort) AS last FROM checklist_items WHERE project_id = $1 AND task_id = $2', [projectId, taskId])).rows[0];
  if (n >= MAX_ITEMS) throw conflict('checklist_full', { max: MAX_ITEMS });
  const { id } = (await db.query('INSERT INTO checklist_items(project_id, task_id, text, sort) VALUES ($1, $2, $3, $4) RETURNING id', [projectId, taskId, text, (last ?? -1) + 1])).rows[0];
  return shown(pick(await listed(db, projectId, taskId), id));
}

// The whole list of a task that has just been made.
export async function firstItems(db, projectId, taskId, texts) {
  if (texts.length > MAX_ITEMS) throw conflict('checklist_full', { max: MAX_ITEMS });
  await db.query('INSERT INTO checklist_items(project_id, task_id, text, sort) SELECT $1, $2, x.text, x.at - 1 FROM unnest($3::text[]) WITH ORDINALITY x(text, at)', [projectId, taskId, texts]);
}

// → { item, change } with change = { before, after } for the audit trail, null when all was so already (ticked twice)
export async function changeItem(db, projectId, taskId, itemId, userId, { text, done, move }) {
  const items = await listed(db, projectId, taskId), old = pick(items, itemId), at = items.indexOf(old), to = at + { up: -1, down: 1 }[move];
  let before = null, after = {};
  if (text !== undefined && text !== old.text) {
    await db.query('UPDATE checklist_items SET text = $3 WHERE project_id = $1 AND id = $2', [projectId, itemId, text]);
    before = { item: old.text };
  }
  if (done !== undefined && done !== !!old.done_at) {
    await db.query(`UPDATE checklist_items SET done_at = ${done ? 'now()' : 'NULL'}, done_by = $3 WHERE project_id = $1 AND id = $2`, [projectId, itemId, done ? userId : null]);
    after.done = done;
  }
  if (move && items[to]) {
    [items[at], items[to]] = [items[to], items[at]];
    await db.query(`UPDATE checklist_items i SET sort = n.sort FROM unnest($3::int[]) WITH ORDINALITY n(id, sort)
      WHERE i.project_id = $1 AND i.task_id = $2 AND i.id = n.id`, [projectId, taskId, items.map(x => x.id)]);
    after.position = to + 1;
  }
  if (!before && !Object.keys(after).length) return { item: shown(old), change: null };
  return { item: shown(pick(await listed(db, projectId, taskId), itemId)), change: { before, after: { item: text ?? old.text, ...after } } };
}

export async function removeItem(db, projectId, taskId, itemId) {
  const row = (await db.query('DELETE FROM checklist_items WHERE project_id = $1 AND task_id = $2 AND id = $3 RETURNING text', [projectId, taskId, itemId])).rows[0];
  if (!row) throw notFound('checklist_item_not_found');
  return row;
}
