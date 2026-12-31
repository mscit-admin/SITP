// Conversations: the channels of a project, and direct messages between two people. Both keep their messages in one
// table; a `conv` object names the conversation and has passed the access check of openChannel or openThread.
//   Unread: messages of others after chat_reads.last_id that are not deleted. A member who has not read a channel yet starts
//   when they were added to the project (project_members.added_at), so earlier history never counts. An administrator who
//   is not a member starts when they first open or mute the channel: before that it does not count for them.
import { query, tx } from '../db/pool.js';
import { bad, conflict, forbidden, notFound, text } from '../utils/http.js';
import { rolesWith } from './access.js';
import { audit } from './logs.js';
import { mentionedNames, mentionedUsers } from './mentions.js';

const PAGE = 50, CATCH_UP = 200, MAX_ID = 2147483647;
export const COUNT_MAX = 100;                            // an unread count stops here; the screen shows 99+
const one = async (db, sql, p) => (await db.query(sql, p)).rows[0];

// ---- text and names ----
// PostgreSQL stores no NUL character
const clean = (max, tidy = s => s) => (v, f) => {
  const s = tidy(text(max, { required: true })(v, f));
  if (s.includes('\0')) throw bad('invalid_field', { field: f });
  return s;
};
export const messageText = clean(4000);
export const channelName = clean(80, s => s.replace(/\s+/g, ' '));

// ---- unread ----
// `where` names the conversation of messages x. The newest COUNT_MAX candidates are enough for an exact count up to there.
const unread = (where, lastId, since) => `(SELECT count(*)::int FROM (SELECT x.created_at FROM messages x WHERE ${where} AND x.id > ${lastId}
    AND x.user_id <> $1 AND x.deleted_at IS NULL ORDER BY x.id DESC LIMIT ${COUNT_MAX}) n WHERE n.created_at > ${since})`;
const START = `coalesce(r.last_id, CASE WHEN pm.user_id IS NULL THEN ${MAX_ID} ELSE 0 END)`;
const SINCE = `coalesce(pm.added_at, '-infinity')`;
const CHANNEL_UNREAD = unread('x.project_id = c.project_id AND x.channel_id = c.id', START, SINCE);
const THREAD_UNREAD = unread('x.thread_id = d.id', 'coalesce(r.last_id, 0)', `'-infinity'`);
// PostgreSQL takes project_id and channel_id for independent, expects a few rows, and would read and sort every unread
// message of every channel (170 ms with 200,000). Without that plan it reads the index from its end and stops (6 ms).
const counting = fn => tx(async db => { await db.query('SET LOCAL enable_bitmapscan = off'); return fn(db); });
// $1 the person, $2 whether a system administrator, $3 the roles with chat.use
const MY_CHANNELS = `FROM channels c JOIN projects p ON p.id = c.project_id
  LEFT JOIN project_members pm ON pm.project_id = c.project_id AND pm.user_id = $1
  LEFT JOIN chat_reads r ON r.user_id = $1 AND r.channel_id = c.id
  WHERE ($2 OR pm.role = ANY($3))`;
const MY_THREADS = `FROM direct_threads d LEFT JOIN chat_reads r ON r.user_id = $1 AND r.thread_id = d.id`;

// The number on the badge: without muted and archived conversations.
export async function totalUnread(user) {
  const p = [user.id, user.is_system_admin, await rolesWith('chat.use')];
  return (await counting(db => one(db, `SELECT (SELECT coalesce(sum(${CHANNEL_UNREAD}), 0)::int ${MY_CHANNELS}
      AND c.archived_at IS NULL AND p.status <> 'archived' AND NOT coalesce(r.muted, false))
    + (SELECT coalesce(sum(${THREAD_UNREAD}), 0)::int ${MY_THREADS} WHERE $1 IN (d.user_a, d.user_b) AND NOT coalesce(r.muted, false)) AS n`, p))).n;
}

// → projects with the channels the person may read; one project when projectId is given
export async function listChannels(user, projectId = null) {
  const params = [user.id, user.is_system_admin, await rolesWith('chat.use'), projectId, await rolesWith('project.manage')];
  const rows = (await counting(db => db.query(`SELECT c.id, c.project_id, c.name, c.is_general, c.archived_at IS NOT NULL AS archived, coalesce(r.muted, false) AS muted,
      p.code, p.name_ar, p.name_en, p.status = 'archived' AS project_archived, $2 OR pm.role = ANY($5) AS manage,
      CASE WHEN c.archived_at IS NULL AND p.status <> 'archived' THEN ${CHANNEL_UNREAD} ELSE 0 END AS unread,
      (SELECT x.created_at FROM messages x WHERE x.project_id = c.project_id AND x.channel_id = c.id ORDER BY x.id DESC LIMIT 1) AS last_at
    ${MY_CHANNELS} AND ($4::int IS NULL OR c.project_id = $4)
    ORDER BY (p.status = 'archived'), p.code, c.is_general DESC, (c.archived_at IS NOT NULL), lower(c.name), c.id`, params))).rows;
  const projects = new Map();
  for (const { project_id: id, code, name_ar, name_en, project_archived: archived, manage: m, ...c } of rows) {
    if (!projects.has(id)) projects.set(id, { id, code, name_ar, name_en, archived, manage: m, channels: [] });
    projects.get(id).channels.push(c);
  }
  return [...projects.values()];
}
// A thread nobody has written in yet is not listed.
export const listThreads = async user => (await counting(db => db.query(`SELECT d.id, o.full_name, o.username, coalesce(r.muted, false) AS muted, ${THREAD_UNREAD} AS unread, l.created_at AS last_at
  ${MY_THREADS} JOIN users o ON o.id = CASE WHEN d.user_a = $1 THEN d.user_b ELSE d.user_a END
    CROSS JOIN LATERAL (SELECT x.id, x.created_at FROM messages x WHERE x.thread_id = d.id ORDER BY x.id DESC LIMIT 1) l
  WHERE $1 IN (d.user_a, d.user_b) ORDER BY l.id DESC`, [user.id]))).rows;

// ---- people ----
// Who can be mentioned in the channels of a project: exactly those who may read them.
const READERS = `FROM users u LEFT JOIN project_members m ON m.user_id = u.id AND m.project_id = $1
  WHERE u.is_active AND (u.is_system_admin OR m.role = ANY($2))`;
export const channelPeople = async projectId => (await query(`SELECT u.username, u.full_name ${READERS} ORDER BY u.full_name, u.id`, [projectId, await rolesWith('chat.use')])).rows;

// Conversations are closed to people who are in projects only in a role without chat.use, as clients are ($2: the roles that
// have it). Someone in no project yet can hear from an administrator.
const TAKES_PART = u => `(${u}.is_system_admin OR EXISTS (SELECT 1 FROM project_members k WHERE k.user_id = ${u}.id AND k.role = ANY($2))
  OR NOT EXISTS (SELECT 1 FROM project_members k WHERE k.user_id = ${u}.id))`;
export const takesPart = async userId => (await one({ query }, `SELECT ${TAKES_PART('u')} AS ok FROM users u WHERE u.id = $1`, [userId, await rolesWith('chat.use')])).ok;
// The one rule for direct messages: `me` ($1) and u are active and take part in conversations, and one of them is a system
// administrator or they share a project that is not archived, in which both have chat.use.
const MAY_TALK = `me.is_active AND u.is_active AND ${TAKES_PART('me')} AND ${TAKES_PART('u')} AND (me.is_system_admin OR u.is_system_admin OR EXISTS (
  SELECT 1 FROM project_members a JOIN project_members b ON b.project_id = a.project_id JOIN projects p ON p.id = a.project_id
  WHERE a.user_id = me.id AND b.user_id = u.id AND a.role = ANY($2) AND b.role = ANY($2) AND p.status <> 'archived'))`;
export async function contacts(user, search) {
  const rows = (await query(`SELECT u.id, u.username, u.full_name FROM users me JOIN users u ON u.id <> me.id WHERE me.id = $1 AND ${MAY_TALK}
      AND (u.full_name ILIKE $3 OR u.username ILIKE $3) ORDER BY u.full_name, u.id LIMIT $4`,
  [user.id, await rolesWith('chat.use'), '%' + search.replace(/[\\%_]/g, '\\$&') + '%', PAGE + 1])).rows;
  return { people: rows.slice(0, PAGE), more: rows.length > PAGE };
}
// Someone who may not be written to answers like someone who does not exist. An existing thread opens in any case.
export async function startThread(user, otherId) {
  const db = { query }, pair = [Math.min(user.id, otherId), Math.max(user.id, otherId)];
  const find = () => one(db, 'SELECT id FROM direct_threads WHERE user_a = $1 AND user_b = $2', pair);
  const known = await find();
  if (known) return known;
  if (!(await one(db, `SELECT 1 FROM users me JOIN users u ON u.id = $3 AND u.id <> me.id WHERE me.id = $1 AND ${MAY_TALK}`, [user.id, await rolesWith('chat.use'), otherId]))) throw notFound('user_not_found');
  // both may start it at the same moment: the second waits here, then finds the thread of the first
  await db.query('INSERT INTO direct_threads(user_a, user_b) VALUES ($1, $2) ON CONFLICT DO NOTHING', pair);
  return find();
}

// ---- one conversation ----
// With `lock` writers of a conversation come one after the other. So its ids are committed in their order, and neither
// "after id" nor a read mark can pass over a message; and nothing is written into a channel while it is being archived.
const LOCK = 'FOR NO KEY UPDATE';
export async function openChannel(db, scope, id, { lock = false } = {}) {
  const c = await one(db, `SELECT id, name, is_general, archived_at FROM channels WHERE project_id = $1 AND id = $2 ${lock ? LOCK : ''}`, [scope.projectId, id]);
  if (!c) throw notFound('channel_not_found');
  const closed = scope.project.status === 'archived' ? 'project_archived' : c.archived_at ? 'channel_archived' : null;
  return { projectId: scope.projectId, id, key: { channel_id: id }, col: 'channel_id', name: c.name, closed, manage: scope.can('project.manage'),
    show: { id, name: c.name, is_general: c.is_general, archived: !!c.archived_at, closed } };
}
export async function openThread(db, user, id, { lock = false } = {}) {
  const d = await one(db, `SELECT user_a, user_b FROM direct_threads WHERE id = $1 AND $2 IN (user_a, user_b) ${lock ? LOCK : ''}`, [id, user.id]);
  if (!d) throw notFound('thread_not_found');
  const o = await one(db, `SELECT u.username, u.full_name, u.is_active, ${MAY_TALK} AS ok FROM users me JOIN users u ON u.id = $3 WHERE me.id = $1`,
    [user.id, await rolesWith('chat.use'), d.user_a === user.id ? d.user_b : d.user_a]);
  const closed = o.ok ? null : o.is_active ? 'direct_no_project' : 'direct_inactive';
  return { projectId: null, id, key: { thread_id: id }, col: 'thread_id', people: [d.user_a, d.user_b], closed, manage: false,
    show: { id, username: o.username, full_name: o.full_name, closed } };
}
// $1 the project (none for a direct thread), $2 the conversation
const inConv = (conv, a = 'x') => (conv.projectId ? `${a}.project_id = $1 AND ${a}.channel_id = $2` : `${a}.project_id IS NOT DISTINCT FROM $1 AND ${a}.thread_id = $2`);
const writable = conv => { if (conv.closed) throw conflict(conv.closed); };

const select = (conv, more) => `SELECT x.id, x.user_id, u.full_name, u.username, x.text, x.created_at, x.edited_at, x.deleted_at IS NOT NULL AS deleted,
    CASE WHEN q.id IS NOT NULL THEN json_build_object('id', q.id, 'full_name', qu.full_name, 'text', left(q.text, 200), 'deleted', q.deleted_at IS NOT NULL) END AS reply
  FROM messages x JOIN users u ON u.id = x.user_id
    LEFT JOIN messages q ON q.id = x.reply_to AND ${inConv(conv, 'q')} LEFT JOIN users qu ON qu.id = q.user_id
  WHERE ${inConv(conv)} ${more}`;
export async function getMessage(db, conv, id) {
  const m = await one(db, select(conv, 'AND x.id = $3'), [conv.projectId, conv.id, id]);
  if (!m) throw notFound('message_not_found');
  return m;
}

// One page in the order of time: the newest, or those before / after / around a message.
// older, newer: whether there are more on that side
export async function page(user, conv, { before, after, around }) {
  const db = { query }, at = before ?? after ?? around ?? MAX_ID;
  const rows = async (cond, order, n) => {
    const r = (await query(select(conv, `AND x.id ${cond} $3 ORDER BY x.id ${order} LIMIT $4`), [conv.projectId, conv.id, at, n + 1])).rows;
    return { rows: order === 'DESC' ? r.slice(0, n).reverse() : r.slice(0, n), more: r.length > n };
  };
  let messages, older = false, newer = false;
  if (after !== undefined) {
    const r = await rows('>', 'ASC', CATCH_UP);
    messages = r.rows; newer = r.more;
  } else if (around !== undefined) {
    await getMessage(db, conv, around);
    const [a, b] = [await rows('<=', 'DESC', PAGE / 2), await rows('>', 'ASC', PAGE / 2)];
    messages = [...a.rows, ...b.rows]; older = a.more; newer = b.more;
  } else {
    const r = await rows(before === undefined ? '<=' : '<', 'DESC', PAGE);
    messages = r.rows; older = r.more;
  }
  const mine = await one(db, `SELECT coalesce(r.muted, false) AS muted, (SELECT x.id FROM messages x WHERE ${inConv(conv)} AND x.id > ${conv.projectId ? START : 'coalesce(r.last_id, 0)'}
      AND x.user_id <> $3 AND x.deleted_at IS NULL AND x.created_at > ${SINCE} ORDER BY x.id LIMIT 1) AS first_unread
    FROM (SELECT 1) s LEFT JOIN chat_reads r ON r.user_id = $3 AND r.${conv.col} = $2 LEFT JOIN project_members pm ON pm.project_id = $1 AND pm.user_id = $3`, [conv.projectId, conv.id, user.id]);
  return { conversation: { ...conv.show, ...mine }, messages, older, newer };
}

// Everyone who may read the conversation, for the signal after a change.
export const audience = async (db, conv) => conv.people ?? (await db.query(`SELECT u.id ${READERS}`, [conv.projectId, await rolesWith('chat.use')])).rows.map(u => u.id);

// ---- writing: inside a transaction, with a conv opened with `lock` ----
// → { message, mentioned: the people who get a notification }
export async function addMessage(db, user, conv, { text: body, reply_to: replyTo = null }) {
  writable(conv);
  if (replyTo !== null) await getMessage(db, conv, replyTo);
  // the clock, not the start of the transaction: times follow the ids
  const { id } = await one(db, `INSERT INTO messages(project_id, ${conv.col}, user_id, text, reply_to, created_at) VALUES ($1,$2,$3,$4,$5,clock_timestamp()) RETURNING id`,
    [conv.projectId, conv.id, user.id, body, replyTo]);
  return { message: await getMessage(db, conv, id), mentioned: await mention(db, user, conv, id, body) };
}
async function mention(db, user, conv, id, body, before = '') {
  if (!conv.projectId) return [];
  const old = mentionedNames(before);
  const ids = (await mentionedUsers(db, conv.projectId, body, 'chat.use')).filter(u => u.id !== user.id && !old.includes(u.username)).map(u => u.id);
  if (!ids.length) return [];
  // not twice for one message, also when a name was taken out and put back
  return (await db.query(`INSERT INTO notifications(user_id, project_id, kind, entity_id, actor_id) SELECT u, $2, 'chat_mention', $3, $4 FROM unnest($1::int[]) u
    WHERE NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u AND n.project_id = $2 AND n.kind = 'chat_mention' AND n.entity_id = $3) RETURNING user_id`,
  [ids, conv.projectId, id, user.id])).rows.map(r => r.user_id);
}
const lockMessage = async (db, conv, id) => {
  const m = await one(db, `SELECT x.user_id, x.text, x.deleted_at FROM messages x WHERE ${inConv(conv)} AND x.id = $3 FOR UPDATE`, [conv.projectId, conv.id, id]);
  if (!m) throw notFound('message_not_found');
  return m;
};
// changed: false when it already was so
export async function editMessage(db, user, conv, id, body) {
  writable(conv);
  const m = await lockMessage(db, conv, id);
  if (m.user_id !== user.id) throw forbidden({ reason: 'not_author' });
  if (m.deleted_at) throw conflict('message_deleted');
  const changed = m.text !== body;
  if (changed) await db.query(`UPDATE messages x SET text = $4, edited_at = clock_timestamp() WHERE ${inConv(conv)} AND x.id = $3`, [conv.projectId, conv.id, id, body]);
  return { changed, message: await getMessage(db, conv, id), mentioned: changed ? await mention(db, user, conv, id, body, m.text) : [] };
}
export async function deleteMessage(db, req, conv, id) {
  writable(conv);
  const m = await lockMessage(db, conv, id), own = m.user_id === req.user.id;
  if (!own && !conv.manage) throw forbidden({ reason: 'not_author' });
  if (m.deleted_at) return { changed: false, message: await getMessage(db, conv, id), mentioned: [] };
  await db.query(`UPDATE messages x SET text = '', deleted_at = clock_timestamp() WHERE ${inConv(conv)} AND x.id = $3`, [conv.projectId, conv.id, id]);
  const gone = conv.projectId ? (await db.query(`DELETE FROM notifications WHERE project_id = $1 AND kind = 'chat_mention' AND entity_id = $2 AND read_at IS NULL RETURNING user_id`, [conv.projectId, id])).rows.map(r => r.user_id) : [];
  const message = await getMessage(db, conv, id);
  if (!own) await audit(db, req, { projectId: conv.projectId, action: 'remove', entity: 'message', entityId: id, label: conv.show.is_general ? 'عام' : conv.name, before: { author: message.full_name } });
  return { changed: true, message, mentioned: gone };
}

// ---- how far a person has read, and mute: their own, so also in an archived project ----
const LAST = conv => `(SELECT coalesce(max(x.id), 0) FROM messages x WHERE ${inConv(conv)})`;
// Never backwards, and never past the last message. → whether it moved
export const markRead = async (user, conv, upTo) => (await query(`INSERT INTO chat_reads AS r (user_id, ${conv.col}, last_id) VALUES ($3, $2, least($4, ${LAST(conv)}))
  ON CONFLICT (user_id, ${conv.col}) DO UPDATE SET last_id = EXCLUDED.last_id WHERE r.last_id < EXCLUDED.last_id`, [conv.projectId, conv.id, user.id, upTo])).rowCount > 0;
// The first row of an administrator who is not a member must not turn the whole history into unread messages.
export const setMuted = (user, conv, muted) => query(`INSERT INTO chat_reads(user_id, ${conv.col}, muted, last_id) VALUES ($3, $2, $4,
    CASE WHEN $1::int IS NULL OR EXISTS (SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $3) THEN 0 ELSE ${LAST(conv)} END)
  ON CONFLICT (user_id, ${conv.col}) DO UPDATE SET muted = EXCLUDED.muted`, [conv.projectId, conv.id, user.id, muted]);

// ---- channels ----
// The general channel shows a translated name: another one of that name would look the same.
const free = async (db, projectId, name, exceptId = 0) => {
  if (['general', 'عام'].includes(name.toLowerCase()) || await one(db, 'SELECT 1 FROM channels WHERE project_id = $1 AND lower(name) = lower($2) AND archived_at IS NULL AND id <> $3', [projectId, name, exceptId])) throw conflict('channel_name_taken');
};
// the index of the database decides when two people take one name at the same moment
const taken = e => { throw e.constraint === 'channels_name_key' ? conflict('channel_name_taken') : e; };
export async function addChannel(db, projectId, user, name) {
  await free(db, projectId, name);
  return one(db, 'INSERT INTO channels(project_id, name, created_by) VALUES ($1,$2,$3) RETURNING id, name', [projectId, name, user.id]).catch(taken);
}
const lockChannel = async (db, projectId, id) => {
  const c = await one(db, 'SELECT id, name, is_general, archived_at FROM channels WHERE project_id = $1 AND id = $2 FOR UPDATE', [projectId, id]);
  if (!c) throw notFound('channel_not_found');
  if (c.is_general) throw conflict('channel_general');
  return c;
};
// → the old row; the name is unchanged when they are equal
export async function renameChannel(db, projectId, id, name) {
  const c = await lockChannel(db, projectId, id);
  if (c.archived_at) throw conflict('channel_archived');
  if (c.name !== name) { await free(db, projectId, name, id); await db.query('UPDATE channels SET name = $3 WHERE project_id = $1 AND id = $2', [projectId, id, name]).catch(taken); }
  return c;
}
export async function archiveChannel(db, projectId, id, archive) {
  const c = await lockChannel(db, projectId, id);
  if (!!c.archived_at === archive) throw conflict(archive ? 'already_archived' : 'not_archived');
  if (!archive) await free(db, projectId, c.name, id);
  await db.query(`UPDATE channels SET archived_at = ${archive ? 'now()' : 'NULL'} WHERE project_id = $1 AND id = $2`, [projectId, id]).catch(taken);
  return c;
}
