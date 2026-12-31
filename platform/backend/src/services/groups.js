// Private channels (table chat_groups): conversations of chosen people, in a project or apart from all. In a project its
// members must have access to it: who loses that loses the channel, and who leaves the project leaves it. Their messages go the way of all conversations
// (services/chat.js, openGroup). Owners manage a group; a system administrator manages every one, without reading it.
import { conflict, forbidden, notFound } from '../utils/http.js';
import { query } from '../db/pool.js';
import { rolesWith } from './access.js';
import { IN_PROJECT, KNOWS, TAKES_PART, takesPart } from './chat.js';
import { chatOf } from './chatrules.js';
import { audit, diff } from './logs.js';

export const MAX_MEMBERS = 200;
const one = async (db, sql, p) => (await db.query(sql, p)).rows[0];
const record = (db, req, action, g, change = {}, entity = 'chat_group') => audit(db, req, { action, entity, entityId: g.id, label: g.name, ...change });

// In a project also whoever manages its channels; then they, too, must have access to it.
export async function mayCreate(user, projectId = null) {
  if (projectId) {
    const p = await one({ query }, 'SELECT p.status, m.role FROM projects p LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $2 WHERE p.id = $1', [projectId, user.id]);
    if (!p || !(user.is_system_admin || (await rolesWith('chat.use')).includes(p.role))) throw notFound('project_not_found');
    if (p.status === 'archived') throw conflict('project_archived');
    if ((await chatOf(user)).write && (await rolesWith('channels.manage')).includes(p.role)) return true;
  }
  if (user.is_system_admin) return true;
  const { write, settings } = await chatOf(user);
  if (!write || settings.groups_by === 'admins' || !(await takesPart(user.id))) return false;
  return settings.groups_by === 'everyone' || !!(await one({ query }, `SELECT 1 FROM project_members m JOIN projects p ON p.id = m.project_id WHERE m.user_id = $1 AND m.role = 'manager' AND p.status <> 'archived'`, [user.id]));
}

// Locked against writing and other changes. Someone who is neither a member nor an administrator hears that there is no such group.
async function managed(db, user, id, { member = false, archived = false } = {}) {
  const g = await one(db, 'SELECT g.id, g.name, g.post, g.archived_at, g.project_id, p.status = \'archived\' AS project_archived FROM chat_groups g LEFT JOIN projects p ON p.id = g.project_id WHERE g.id = $1 FOR NO KEY UPDATE OF g', [id]);
  const me = g && await one(db, 'SELECT is_owner FROM chat_group_members WHERE group_id = $1 AND user_id = $2', [id, user.id]);
  if (!g || (!me && !user.is_system_admin) || (!member && !user.is_system_admin && !(await one(db, `SELECT 1 FROM chat_groups g WHERE g.id = $1 AND ${IN_PROJECT('false', '$2', '$3')}`, [id, user.id, await rolesWith('chat.use')])))) throw notFound('group_not_found');
  if (!member && !me?.is_owner && !user.is_system_admin) throw forbidden({ reason: 'not_group_owner' });
  if (g.project_archived && !member) throw conflict('project_archived');
  if (g.archived_at && !archived) throw conflict('group_archived');
  return g;
}

export async function groupDetail(user, id) {
  const db = { query }, g = await one(db, 'SELECT g.id, g.name, g.post, g.archived_at IS NOT NULL AS archived, g.created_at, g.project_id, p.code, p.name_ar, p.name_en, coalesce(p.status = \'archived\', false) AS project_archived FROM chat_groups g LEFT JOIN projects p ON p.id = g.project_id WHERE g.id = $1', [id]);
  const members = g ? (await query(`SELECT u.id, u.username, u.full_name, gm.is_owner, gm.joined_at, u.is_active AND ${TAKES_PART('u')} AND ${IN_PROJECT('u.is_system_admin', 'u.id', '$2')} AS takes_part
    FROM chat_group_members gm JOIN chat_groups g ON g.id = gm.group_id JOIN users u ON u.id = gm.user_id WHERE gm.group_id = $1 ORDER BY gm.is_owner DESC, u.full_name, u.id`, [id, await rolesWith('chat.use')])).rows : [];
  const me = members.find(m => m.id === user.id);
  if (!g || (!me?.takes_part && !user.is_system_admin)) throw notFound('group_not_found');
  return { ...g, member: !!me, manage: !!me?.is_owner || user.is_system_admin, members, max: MAX_MEMBERS };
}

// In a project: its people. Otherwise only people the person knows (services/chat.js); for an administrator, everyone who
// takes part in conversations.
async function add(db, user, g, ids, owner = null) {
  const people = (await db.query(`SELECT u.id, u.full_name FROM users me JOIN users u ON u.id = ANY($3) JOIN chat_groups g ON g.id = $4 WHERE me.id = $1 AND u.is_active AND ${TAKES_PART('u')}
    AND ${IN_PROJECT('u.is_system_admin', 'u.id', '$2')} AND (g.project_id IS NOT NULL OR u.id = $1 OR (${KNOWS})) ORDER BY u.id`, [user.id, await rolesWith('chat.use'), ids, g.id])).rows;
  if (people.length !== ids.length) throw notFound('user_not_found');
  const { n } = await one(db, 'SELECT count(*)::int AS n FROM chat_group_members WHERE group_id = $1 AND NOT (user_id = ANY($2))', [g.id, ids]);
  if (n + ids.length > MAX_MEMBERS) throw conflict('group_full', { max: MAX_MEMBERS });
  // what was written before they came stays unseen
  const added = (await db.query(`INSERT INTO chat_group_members(group_id, user_id, is_owner, from_id) SELECT $1, u, u IS NOT DISTINCT FROM $3::int, (SELECT coalesce(max(id), 0) FROM messages WHERE group_id = $1)
    FROM unnest($2::int[]) u ON CONFLICT DO NOTHING RETURNING user_id`, [g.id, ids, owner])).rows.map(r => r.user_id);
  return people.filter(p => added.includes(p.id));
}

// owner: another person than the one who makes it (administrators, who then need not be a member)
export async function createGroup(db, req, { name, members = [], post = 'all', owner, project_id: projectId = null }) {
  const { user } = req, first = owner ?? user.id;
  const g = await one(db, 'INSERT INTO chat_groups(name, post, created_by, project_id) VALUES ($1,$2,$3,$4) RETURNING id, name, post', [name, post, user.id, projectId]);
  const people = await add(db, user, g, [...new Set([first, ...members])], first);
  await record(db, req, 'create', g, { after: { name, post, ...(projectId ? { project: (await one(db, 'SELECT code FROM projects WHERE id = $1', [projectId])).code } : {}), members: people.map(p => p.full_name) } });
  return g;
}
export async function changeGroup(db, req, id, fields) {
  const g = await managed(db, req.user, id), change = diff(g, fields);
  if (!change) return g;
  const now = await one(db, 'UPDATE chat_groups SET name = $2, post = $3 WHERE id = $1 RETURNING id, name, post', [id, fields.name ?? g.name, fields.post ?? g.post]);
  await record(db, req, 'update', now, change);
  return now;
}
export async function archiveGroup(db, req, id, archive) {
  const g = await managed(db, req.user, id, { archived: true });
  if (!!g.archived_at === archive) throw conflict(archive ? 'already_archived' : 'not_archived');
  if (!archive && !(await one(db, 'SELECT 1 FROM chat_group_members WHERE group_id = $1 LIMIT 1', [id]))) throw conflict('group_empty');
  await db.query(`UPDATE chat_groups SET archived_at = ${archive ? 'now()' : 'NULL'} WHERE id = $1`, [id]);
  await record(db, req, archive ? 'archive' : 'restore', g);
  return g;
}
export async function addMembers(db, req, id, ids) {
  const g = await managed(db, req.user, id), people = await add(db, req.user, g, ids);
  if (people.length) await record(db, req, 'create', g, { after: { members: people.map(p => p.full_name) } }, 'group_member');
  return g;
}
const memberOf = async (db, id, userId) => {
  const m = await one(db, 'SELECT gm.is_owner, u.full_name FROM chat_group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = $1 AND gm.user_id = $2', [id, userId]);
  if (!m) throw notFound('member_not_found');
  return m;
};
const otherOwner = (db, id, userId) => one(db, 'SELECT 1 FROM chat_group_members WHERE group_id = $1 AND is_owner AND user_id <> $2 LIMIT 1', [id, userId]);
export async function setOwner(db, req, id, userId, isOwner) {
  const g = await managed(db, req.user, id), m = await memberOf(db, id, userId);
  if (m.is_owner === isOwner) return g;
  if (!isOwner && !(await otherOwner(db, id, userId))) throw conflict('group_last_owner');
  await db.query('UPDATE chat_group_members SET is_owner = $3 WHERE group_id = $1 AND user_id = $2', [id, userId, isOwner]);
  await record(db, req, 'update', g, { before: { member: m.full_name, group_owner: m.is_owner }, after: { member: m.full_name, group_owner: isOwner } }, 'group_member');
  return g;
}
// Also how a member leaves. A group is never without an owner: the longest member takes over; an empty one is archived.
export async function removeMember(db, req, id, userId) {
  const g = await managed(db, req.user, id, { member: userId === req.user.id, archived: userId === req.user.id }), m = await memberOf(db, id, userId);
  await drop(db, id, userId, m);
  await record(db, req, 'remove', g, { before: { member: m.full_name } }, 'group_member');
  return g;
}
async function drop(db, id, userId, m) {
  await db.query('DELETE FROM chat_group_members WHERE group_id = $1 AND user_id = $2', [id, userId]);
  await db.query('DELETE FROM chat_reads WHERE group_id = $1 AND user_id = $2', [id, userId]);
  if (m.is_owner && !(await otherOwner(db, id, userId))) await db.query(`UPDATE chat_group_members SET is_owner = true WHERE group_id = $1 AND user_id =
    (SELECT user_id FROM chat_group_members WHERE group_id = $1 ORDER BY joined_at, user_id LIMIT 1)`, [id]);
  await db.query('UPDATE chat_groups g SET archived_at = now() WHERE id = $1 AND archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM chat_group_members WHERE group_id = g.id)', [id]);
}
// Someone leaves the project: also its private channels, so that a later return does not open what was written meanwhile.
export async function leaveProject(db, projectId, userId) {
  const rows = (await db.query(`SELECT g.id, gm.is_owner FROM chat_groups g JOIN chat_group_members gm ON gm.group_id = g.id JOIN users u ON u.id = gm.user_id
    WHERE g.project_id = $1 AND gm.user_id = $2 AND NOT u.is_system_admin ORDER BY g.id FOR NO KEY UPDATE OF g`, [projectId, userId])).rows;
  for (const g of rows) await drop(db, g.id, userId, g);
}
