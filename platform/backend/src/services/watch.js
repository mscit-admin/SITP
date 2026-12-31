// Who follows a task, and the news they get about it. News is written in the transaction of the change and signalled after
// it; it goes only to people who may see tasks now, and never to the person who made the change.
import { projectTx } from '../middleware/scope.js';
import { rolesWith } from './access.js';
import { signal } from './live.js';
import { mentionedUsers } from './mentions.js';

const FIELDS = ['percent', 'test_status', 'review_status', 'assignee_id', 'planned_start', 'planned_due', 'priority'];     // what followers hear about
const people = async (db, sql, params) => (await db.query(sql, params)).rows.map(r => r.user_id);

// By name, only those who may see the task now. `watching`: the reader.
export async function watchersOf(db, projectId, taskId, userId) {
  const { rows } = await db.query(`SELECT u.id, u.username, u.full_name FROM task_watchers w JOIN users u ON u.id = w.user_id AND u.is_active
      LEFT JOIN project_members m ON m.project_id = w.project_id AND m.user_id = w.user_id
    WHERE w.project_id = $1 AND w.task_id = $2 AND w.watching AND (u.is_system_admin OR m.role = ANY($3)) ORDER BY u.full_name, u.id`,
  [projectId, taskId, await rolesWith('task.view')]);
  return { watching: rows.some(w => w.id === userId), watchers: rows.map(({ id, ...w }) => w) };
}
export const setWatching = (db, projectId, taskId, userId, on) => db.query(`INSERT INTO task_watchers(project_id, task_id, user_id, watching) VALUES ($1,$2,$3,$4)
  ON CONFLICT (project_id, task_id, user_id) DO UPDATE SET watching = EXCLUDED.watching`, [projectId, taskId, userId, on]);

// rows: [{ task, person }]. Whoever stopped following stays that way.
const follow = (db, projectId, rows) => db.query(`INSERT INTO task_watchers(project_id, task_id, user_id, watching)
  SELECT $1, x.task, x.person, true FROM jsonb_to_recordset($2) AS x(task int, person int) ORDER BY x.task ON CONFLICT DO NOTHING`, [projectId, JSON.stringify(rows)]);

// items: [{ task, detail, skip: [user ids] }], all in one statement. Unread news of the same kind on a task counts up. Its id
// becomes a new one: the list is ordered by id, and "read up to" an id must not cover what came after it was shown.
// Rows are locked in the order of markRead (services/notifications.js), so the two never wait for each other.
const tell = async (db, projectId, actorId, kind, items) => people(db, `INSERT INTO notifications AS n (user_id, project_id, kind, entity_id, actor_id, detail)
  SELECT w.user_id, $1, $2, x.task, $3, x.detail FROM jsonb_to_recordset($4) AS x(task int, detail jsonb, skip int[])
    JOIN task_watchers w ON w.project_id = $1 AND w.task_id = x.task AND w.watching AND w.user_id <> $3 AND w.user_id <> ALL (x.skip)
    JOIN users u ON u.id = w.user_id AND u.is_active LEFT JOIN project_members m ON m.project_id = $1 AND m.user_id = w.user_id
  WHERE u.is_system_admin OR m.role = ANY($5) ORDER BY w.user_id, x.task
  ON CONFLICT (user_id, kind, entity_id) WHERE read_at IS NULL AND kind IN ('note', 'change') DO UPDATE
    SET id = DEFAULT, emailed_at = NULL, times = n.times + 1, actor_id = EXCLUDED.actor_id, created_at = EXCLUDED.created_at,
      detail = (SELECT jsonb_agg(DISTINCT f) FROM jsonb_array_elements(coalesce(n.detail, '[]') || coalesce(EXCLUDED.detail, '[]')) f)
  RETURNING user_id`, [projectId, kind, actorId, JSON.stringify(items), await rolesWith('task.view')]);

// projectTx for a change that is news. Call these before audit(), which holds the lock of the chain:
//   changed([{ task, change, fields }])  change: { after } of a task edit; fields: names of what else changed
//   assigned([{ task, person }])         also starts their following; changed() calls it by itself
//   noted(task, text), follows(task)
//   heard(people, tasks)                 more people to signal after it
// by: { id, skip } for a change on request: the news names that person, and does not go to `skip`
export async function newsTx(req, fn) {
  const { projectId } = req.scope, me = req.user.id, told = new Set(), tasks = new Set();
  const heard = (ids, about) => { for (const i of ids) told.add(i); for (const i of about) tasks.add(i); };
  const result = await projectTx(req, db => {
    const assigned = async (rows, by = me) => {
      if (!rows.length) return;
      await follow(db, projectId, rows);
      heard(await people(db, `INSERT INTO notifications(user_id, project_id, kind, entity_id, actor_id) SELECT x.person, $1, 'assigned', x.task, $2
        FROM jsonb_to_recordset($3) AS x(task int, person int) WHERE x.person <> $2 ORDER BY x.task RETURNING user_id`, [projectId, by, JSON.stringify(rows)]), rows.map(r => r.task));
    };
    return fn(db, {
      assigned, heard,
      follows: task => follow(db, projectId, [{ task, person: me }]),
      async changed(list, { id: by, skip = [] } = { id: me }) {
        const items = list.map(({ task, change, fields = [] }) => ({ task, detail: [...FIELDS.filter(f => f in (change?.after ?? {})), ...fields], person: change?.after.assignee_id }))
          .filter(x => x.detail.length);
        if (!items.length) return;
        // the new assignee hears that the task is theirs, which is enough
        heard(await tell(db, projectId, by, 'change', items.map(({ person, ...x }) => ({ ...x, skip: person ? [...skip, person] : skip }))), items.map(x => x.task));
        await assigned(items.filter(x => x.person).map(({ task, person }) => ({ task, person })), by);
      },
      async noted(task, text) {
        await follow(db, projectId, [{ task, person: me }]);
        const mentioned = (await mentionedUsers(db, projectId, text, 'task.view')).map(u => u.id).filter(i => i !== me);
        heard(await people(db, `INSERT INTO notifications(user_id, project_id, kind, entity_id, actor_id) SELECT unnest($1::int[]), $2, 'mention', $3, $4 RETURNING user_id`,
          [mentioned, projectId, task, me]), [task]);
        heard(await tell(db, projectId, me, 'note', [{ task, skip: mentioned }]), [task]);
      },
    });
  });
  if (told.size) signal(told, 'notifications', tasks.size === 1 ? { task_id: [...tasks][0] } : {});
  return result;
}
