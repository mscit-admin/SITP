// Changes of tasks that wait for approval, in projects that want it (projects.approval_required). Whoever may approve changes
// a task directly; for anyone else the same edit is tried, undone, and kept as a request. So a request was possible when it
// was made, and approving it is the same edit once more. One open request per person and task: a further change joins it.
// Locks are taken in this order: request, labels and columns, task.
import { query } from '../db/pool.js';
import { conflict, forbidden, HttpError, notFound } from '../utils/http.js';
import { permissionsOf, rolesWith } from './access.js';
import { stageOf } from './board.js';
import { today } from './calendar.js';
import { columnOf, columnsOf } from './columns.js';
import { sha256 } from './crypto.js';
import { applyEdits, editTask, lockBeside, moveFields, structural } from './edits.js';
import { audit } from './logs.js';
import { LIVE_TASKS, lockTask } from './structure.js';
import { newsTx } from './watch.js';

const LOCK = 7203018;
const MOVE = ['percent', 'test_status', 'review_status', 'actual_start', 'actual_done', 'board_column_id', 'board_column'];      // what a move decides as a whole
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const names = c => ({ name_ar: c.name_ar, name_en: c.name_en });
const record = (db, req, action, task, change) => audit(db, req, { projectId: req.scope.projectId, action, entity: 'task_request', entityId: task.id, label: task.title_ar, ...change });
// A stored request → what editTask() takes
const editOf = ({ depends_on, labels, board_column, ...fields }, extra) => ({ fields, depends_on, labels, moved: !!board_column, ...extra });

// What belongs to tasks but is stored beside them: Map(task → { depends_on: [ids], labels: [ids] }). Dependencies on archived
// tasks are not shown to anyone and not touched by an edit.
async function besides(db, projectId, ids) {
  const deps = (await db.query(`SELECT d.task_id, d.depends_on_id AS id FROM task_dependencies d WHERE d.project_id = $1 AND d.task_id = ANY($2)
    AND d.depends_on_id IN (SELECT t.id ${LIVE_TASKS} AND t.project_id = $1) ORDER BY 2`, [projectId, ids])).rows;
  const labels = (await db.query('SELECT task_id, label_id AS id FROM task_labels WHERE project_id = $1 AND task_id = ANY($2) ORDER BY 2', [projectId, ids])).rows;
  const of = (rows, id) => rows.filter(r => r.task_id === id).map(r => r.id);
  return new Map(ids.map(id => [id, { depends_on: of(deps, id), labels: of(labels, id) }]));
}

// Members who may approve; in a project without any, the system administrators.
async function approversOf(db, projectId, except) {
  const members = (await db.query(`SELECT u.id FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 AND u.is_active AND u.id <> $2
    AND m.role = ANY($3) ORDER BY u.id`, [projectId, except, await rolesWith('task.approve')])).rows;
  return (members.length ? members : (await db.query('SELECT id FROM users WHERE is_system_admin AND is_active AND id <> $1 ORDER BY id', [except])).rows).map(u => u.id);
}

// The one way to edit tasks for the routes: list as in editTask(). → { done: [results] }, or { pending: [requests] }
export async function changeTasks(db, req, news, list) {
  const { projectId, can } = req.scope;
  // the row of the project is locked (projectTx), so the switch cannot change meanwhile
  const wait = !can('task.approve') && (await db.query('SELECT approval_required AS on FROM projects WHERE id = $1', [projectId])).rows[0].on;
  const open = wait ? await lockOwn(db, projectId, req.user.id, list.map(x => x.task)) : new Map(), asked = [...open.values()].map(q => q.after);
  await lockBeside(db, projectId, asked.flatMap(a => a.labels ?? []), asked.map(a => a.board_column_id)).catch(e => { throw e instanceof HttpError ? conflict('request_stuck') : e; });
  await lockBeside(db, projectId, list.flatMap(x => [...(x.labels ?? []), x.add_label]), list.map(x => x.move?.column));
  if (!wait) return { done: await applyEdits(db, req, news, list) };

  const columns = await columnsOf(db, projectId), kept = [];
  for (const x of list) kept.push(await ask(db, req, x, open.get(x.task), columns));
  const fresh = kept.filter(k => k.request);
  if (fresh.length) {
    const approvers = await approversOf(db, projectId, req.user.id);
    // whoever has not read about a request yet hears nothing more of it
    await db.query(`INSERT INTO notifications(user_id, project_id, kind, entity_id, actor_id) SELECT u, $1, 'request_asked', q, $2 FROM unnest($3::int[]) u, unnest($4::int[]) q ORDER BY u, q
      ON CONFLICT (user_id, entity_id) WHERE read_at IS NULL AND kind = 'request_asked' DO NOTHING`, [projectId, req.user.id, approvers, fresh.map(k => k.request.id)]);
    news.heard([...approvers, req.user.id], fresh.map(k => k.row.id));
    for (const k of fresh) await record(db, req, 'request', k.row, k.change);
  }
  // nothing new was asked for: the task as it is
  return { pending: fresh.map(k => k.request), done: kept };
}

// The open requests of one person about these tasks: Map(task → request), locked. Their edits go one after the other, so
// two of them never make two requests.
async function lockOwn(db, projectId, userId, tasks) {
  await db.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK, userId]);
  return new Map((await db.query(`SELECT * FROM change_requests WHERE project_id = $1 AND requester_id = $2 AND task_id = ANY($3) AND status = 'open' ORDER BY id FOR UPDATE`,
    [projectId, userId, tasks])).rows.map(q => [q.task_id, q]));
}

// One edit, kept as a request. q: the open request it joins.
async function ask(db, req, x, q, columns) {
  const { projectId, can } = req.scope, row = await lockTask(db, projectId, x.task);
  const have = { ...row, ...(await besides(db, projectId, [row.id])).get(row.id) };
  const want = { ...(x.move ? moveFields(row, x.move, columns, { mayApprove: false }) : x.fields), depends_on: x.depends_on,
    labels: x.add_label ? [...new Set([...(q?.after.labels ?? have.labels), x.add_label])].sort((a, b) => a - b) : x.labels };
  // the page shows the present values and a form sends all of them: only what differs is asked for
  const fresh = Object.fromEntries(Object.entries(want).filter(([k, v]) => v !== undefined && !same(v, have[k])));
  const isNew = Object.keys(fresh).length > 0, kept = { ...q?.after };
  // a move replaces the progress asked for before, and a new percentage an earlier move
  if (isNew && (x.move || ('percent' in fresh && kept.board_column))) for (const k of MOVE) delete kept[k];
  for (const k of Object.keys(kept)) if (k !== 'board_column' && same(kept[k], have[k])) delete kept[k];
  const after = isNew ? { ...kept, ...fresh } : {}, moved = isNew && (!!x.move || !!kept.board_column), day = q && !('percent' in fresh) ? q.day : today();

  await db.query('SAVEPOINT attempt');
  const tried = await editTask(db, projectId, { id: req.user.id, can }, editOf(after, { task: row.id, version: x.version, moved, day }));
  await db.query('ROLLBACK TO SAVEPOINT attempt');
  await db.query('RELEASE SAVEPOINT attempt');
  if (!isNew) return { row };

  const before = Object.fromEntries(Object.keys(after).map(k => [k, k in fresh ? have[k] : q.before[k]]));
  if (moved) {
    before.board_column = names(columnOf(columns, row, stageOf(row)));
    after.board_column = names(columnOf(columns, tried.row, stageOf(tried.row)));
  }
  const values = [JSON.stringify(before), JSON.stringify(after), row.version, day];
  const { id, revision } = (await (q ? db.query(`UPDATE change_requests SET before = $3, after = $4, task_version = $5, day = $6, revision = revision + 1, updated_at = now()
      WHERE project_id = $1 AND id = $2 RETURNING id, revision`, [projectId, q.id, ...values])
    : db.query('INSERT INTO change_requests(project_id, task_id, requester_id, before, after, task_version, day) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, revision',
      [projectId, row.id, req.user.id, ...values]))).rows[0];
  return { row, request: { id, task_id: row.id, revision }, change: { before: tried.before, after: tried.after } };
}

// ---- decisions ----
async function lockOpen(db, req, id, revision) {
  const q = (await db.query(`SELECT q.*, u.username, u.is_active, CASE WHEN u.is_system_admin THEN 'admin' ELSE m.role END AS role FROM change_requests q JOIN users u ON u.id = q.requester_id
      LEFT JOIN project_members m ON m.project_id = q.project_id AND m.user_id = q.requester_id
    WHERE q.project_id = $1 AND q.id = $2 FOR UPDATE OF q`, [req.scope.projectId, id])).rows[0];
  if (!q) throw notFound('request_not_found');
  // without a revision: the requester's own, taken back whatever it says now
  if (revision !== undefined && q.requester_id === req.user.id) throw forbidden({ reason: 'own_request' });
  if (revision === undefined && q.requester_id !== req.user.id) throw notFound('request_not_found');
  if (q.status !== 'open') throw conflict('request_decided');
  if (revision !== undefined && q.revision !== revision) throw conflict('request_changed');
  return q;
}
// Ends an open request, tells the requester, and refreshes the pages of those who had it before them.
async function close(db, req, news, q, status, reason = '') {
  const { projectId } = req.scope;
  await db.query('UPDATE change_requests SET status = $3, reason = $4, decided_at = now(), decided_by = $5 WHERE project_id = $1 AND id = $2', [projectId, q.id, status, reason, req.user.id]);
  if (status !== 'withdrawn') await db.query(`INSERT INTO notifications(user_id, project_id, kind, entity_id, actor_id) VALUES ($1,$2,$3,$4,$5)`,
    [q.requester_id, projectId, 'request_' + status, q.id, req.user.id]);
  news.heard([...await approversOf(db, projectId, 0), q.requester_id], [q.task_id]);
}

const rightsOf = async q => { const has = q.is_active && q.role ? await permissionsOf(q.role) : []; return p => has.includes(p); };
// The requester left, or may no longer make this change themselves.
const lostRight = (q, can, task) => !can('task.progress') || (task.assignee_id !== q.requester_id && !can('task.progress.any'))
  || (structural(Object.keys(q.after), !!q.after.board_column) && !can('structure.edit'));
// The requested fields that others have changed since, and not to what was asked for
const differing = (q, have) => Object.keys(q.after).filter(k => k !== 'board_column' && !same(have[k], q.before[k]) && !same(have[k], q.after[k]));
const stampOf = (q, have) => sha256(JSON.stringify(Object.keys(q.after).map(k => have[k]))).slice(0, 16);

// seen: the present values the approver was shown and confirmed (the stamp of an earlier request_outdated)
export const approve = (req, id, { revision, seen }) => newsTx(req, async (db, news) => {
  const { projectId, can: approver } = req.scope, q = await lockOpen(db, req, id, revision), requester = await rightsOf(q);
  let row;
  try {
    await lockBeside(db, projectId, q.after.labels ?? [], [q.after.board_column_id]);
    row = await lockTask(db, projectId, q.task_id);
    if (row.archived_at) throw conflict('item_archived');
    if (lostRight(q, requester, row)) throw conflict('requester_lost_right');
    const have = { ...row, ...(await besides(db, projectId, [row.id])).get(row.id) }, stamp = stampOf(q, have);
    if (differing(q, have).length && seen !== stamp) throw conflict('request_outdated', { seen: stamp, changes: (await shown(db, projectId, [{ ...q, task: row }]))[0].changes });
    await close(db, req, news, q, 'approved');
    // the requester's own rights, with the approval that was missing. Followers hear of a change by the requester.
    await applyEdits(db, req, news, [editOf(q.after, { task: row.id, day: q.day })],
      { who: { id: q.requester_id, can: p => (p === 'task.approve' ? approver(p) : requester(p)) }, by: { id: q.requester_id, skip: [req.user.id] } });
    await record(db, req, 'approve', row, { after: { requested_by: q.username } });
  } catch (e) {
    // a rule that did not stand in the way when it was asked for
    if (e instanceof HttpError && !['requester_lost_right', 'request_outdated'].includes(e.code)) throw conflict('request_refused', { ...e.extra, reason: e.extra?.reason ?? e.code });
    throw e;
  }
  return { ok: true };
});

export const reject = (req, id, { revision, reason = '' }) => newsTx(req, async (db, news) => {
  const q = await lockOpen(db, req, id, revision), row = await lockTask(db, req.scope.projectId, q.task_id);
  await close(db, req, news, q, 'rejected', reason);
  await record(db, req, 'reject', row, { after: { requested_by: q.username, ...(reason ? { reason } : {}) } });
  return { ok: true };
});
export const withdraw = (req, id) => newsTx(req, async (db, news) => {
  const q = await lockOpen(db, req, id), row = await lockTask(db, req.scope.projectId, q.task_id);
  await close(db, req, news, q, 'withdrawn');
  await record(db, req, 'withdraw', row);
  return { ok: true };
});

// ---- reading ----
const FROM = `FROM change_requests q JOIN tasks t ON t.project_id = q.project_id AND t.id = q.task_id JOIN users u ON u.id = q.requester_id
  LEFT JOIN project_members m ON m.project_id = q.project_id AND m.user_id = q.requester_id LEFT JOIN users d ON d.id = q.decided_by
  WHERE q.project_id = $1 AND ($2::int IS NULL OR q.requester_id = $2)`;
const COLS = `q.*, to_jsonb(t) AS task, u.full_name AS requester, u.is_active, CASE WHEN u.is_system_admin THEN 'admin' ELSE m.role END AS role, d.full_name AS decided_name`;
// Approvers see every request of the project, others their own.
const whose = req => (req.scope.can('task.approve') ? null : req.user.id);

// Rows with ids → the changes in words: names instead of ids, for each field { field, before, after, now? }; now: where someone
// else changed it since. An id that is gone becomes { gone: true }.
async function shown(db, projectId, rows) {
  const beside = await besides(db, projectId, [...new Set(rows.filter(q => q.status === 'open').map(q => q.task_id))]);
  const haves = new Map(rows.map(q => [q.id, { ...q.task, ...beside.get(q.task_id) }]));
  const ids = k => [...new Set(rows.flatMap(q => [q.before[k], q.after[k], haves.get(q.id)[k]]).flat().filter(Number.isInteger))];
  const map = async (k, sql, p = [projectId]) => { const l = ids(k); return new Map(l.length ? (await db.query(sql, [l, ...p])).rows.map(({ id, ...x }) => [id, x]) : []); };
  const by = {
    component_id: await map('component_id', 'SELECT id, name_ar, name_en FROM components WHERE id = ANY($1) AND project_id = $2'),
    assignee_id: await map('assignee_id', 'SELECT id, full_name AS name FROM users WHERE id = ANY($1)', []),
    depends_on: await map('depends_on', 'SELECT id, number, title_ar, title_en FROM tasks WHERE id = ANY($1) AND project_id = $2'),
    labels: await map('labels', 'SELECT id, name, color FROM labels WHERE id = ANY($1) AND project_id = $2'),
  };
  const columns = rows.some(q => q.after.board_column) ? await columnsOf(db, projectId) : [];
  const word = (k, v) => (by[k] && v !== null && v !== undefined ? Array.isArray(v) ? v.map(i => by[k].get(i) ?? { gone: true }) : by[k].get(v) ?? { gone: true } : v);
  const out = [];
  for (const q of rows) {
    const have = haves.get(q.id), open = q.status === 'open', differs = open ? differing(q, have) : [];
    const now = k => (k === 'board_column' ? differs.includes('board_column_id') && { now: names(columnOf(columns, have, stageOf(have))) } : differs.includes(k) && { now: word(k, have[k]) });
    out.push({ id: q.id, revision: q.revision, status: q.status, requester: q.requester, requester_id: q.requester_id, created_at: q.created_at, updated_at: q.updated_at,
      task: { id: q.task.id, number: q.task.number, title_ar: q.task.title_ar, title_en: q.task.title_en, archived: !!q.task.archived_at },
      changes: [...(q.after.board_column ? ['board_column'] : []), ...Object.keys(q.after).filter(k => !['board_column', 'board_column_id'].includes(k))]
        .map(k => ({ field: k, before: word(k, q.before[k]), after: word(k, q.after[k]), ...now(k) })),
      ...(open ? { lost: lostRight(q, await rightsOf(q), have) } : { decided_at: q.decided_at, decided_by: q.decided_name, reason: q.reason }) });
  }
  return out;
}

const SHOWN = 200, HISTORY = 50;
export async function listRequests(req) {
  const { projectId } = req.scope, db = { query }, p = [projectId, whose(req)];
  const open = (await query(`SELECT ${COLS} ${FROM} AND q.status = 'open' ORDER BY q.created_at, q.id LIMIT ${SHOWN}`, p)).rows;
  const decided = (await query(`SELECT ${COLS} ${FROM} AND q.status IN ('approved', 'rejected') ORDER BY q.decided_at DESC, q.id DESC LIMIT ${HISTORY}`, p)).rows;
  return { total: await openCount(req), open: await shown(db, projectId, open), decided: await shown(db, projectId, decided) };
}
export const openCount = async req => (await query(`SELECT count(*)::int AS n FROM change_requests WHERE project_id = $1 AND status = 'open' AND ($2::int IS NULL OR requester_id = $2)`,
  [req.scope.projectId, whose(req)])).rows[0].n;

// Open requests of others, per project: those a person who may approve there can decide. → Map(projectId → number)
export const waitingFor = async (userId, projectIds) => new Map((await query(`SELECT project_id, count(*)::int AS n FROM change_requests
  WHERE project_id = ANY($1) AND status = 'open' AND requester_id <> $2 GROUP BY 1`, [projectIds, userId])).rows.map(r => [r.project_id, r.n]));

// Tasks with the open requests the reader may see, as `pending`; it is missing where there is none.
export async function withPending(req, tasks) {
  if (!tasks.length) return tasks;
  const { projectId } = req.scope;
  const rows = (await query(`SELECT ${COLS} ${FROM} AND q.status = 'open' AND q.task_id = ANY($3) ORDER BY q.created_at, q.id`, [projectId, whose(req), tasks.map(t => t.id)])).rows;
  if (!rows.length) return tasks;
  const by = Map.groupBy(await shown({ query }, projectId, rows), q => q.task.id);
  return tasks.map(t => (by.has(t.id) ? { ...t, pending: by.get(t.id).map(({ task, ...q }) => q) } : t));
}
