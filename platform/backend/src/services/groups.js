// Groups: conversations of chosen people, apart from projects. Their messages go the way of all conversations
// (services/chat.js, openGroup). Owners manage a group; a system administrator manages every one, without reading it.
import { conflict, forbidden, notFound } from '../utils/http.js';
import { query } from '../db/pool.js';
import { rolesWith } from './access.js';
import { KNOWS, TAKES_PART, takesPart } from './chat.js';
import { chatOf } from './chatrules.js';
import { audit, diff } from './logs.js';

export const MAX_MEMBERS = 200;
const one = async (db, sql, p) => (await db.query(sql, p)).rows[0];
const record = (db, req, action, g, change = {}, entity = 'chat_group') => audit(db, req, { action, entity, entityId: g.id, label: g.name, ...change });

export async function mayCreate(user) {
  if (user.is_system_admin) return true;
  const { write, settings } = await chatOf(user);
  if (!write || settings.groups_by === 'admins' || !(await takesPart(user.id))) return false;
  return settings.groups_by === 'everyone' || !!(await one({ query }, `SELECT 1 FROM project_members m JOIN projects p ON p.id = m.project_id WHERE m.user_id = $1 AND m.role = 'manager' AND p.status <> 'archived'`, [user.id]));
}

// Locked against writing and other changes. Someone who is neither a member nor an administrator hears that there is no such group.
async function managed(db, user, id, { member = false, archived = false } = {}) {
  const g = await one(db, 'SELECT id, name, post, archived_at FROM chat_groups WHERE id = $1 FOR NO KEY UPDATE', [id]);
  const me = g && await one(db, 'SELECT is_owner FROM chat_group_members WHERE group_id = $1 AND user_id = $2', [id, user.id]);
  if (!g || (!me && !user.is_system_admin)) throw notFound('group_not_found');
  if (!member && !me?.is_owner && !user.is_system_admin) throw forbidden({ reason: 'not_group_owner' });
  if (g.archived_at && !archived) throw conflict('group_archived');
  return g;
}

export async function groupDetail(user, id) {
  const db = { query }, g = await one(db, 'SELECT id, name, post, archived_at IS NOT NULL AS archived, created_at FROM chat_groups WHERE id = $1', [id]);
  const members = g ? (await query(`SELECT u.id, u.username, u.full_name, gm.is_owner, gm.joined_at, u.is_active AND ${TAKES_PART('u')} AS takes_part
    FROM chat_group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = $1 ORDER BY gm.is_owner DESC, u.full_name, u.id`, [id, await rolesWith('chat.use')])).rows : [];
  const me = members.find(m => m.id === user.id);
  if (!g || (!me?.takes_part && !user.is_system_admin)) throw notFound('group_not_found');
  return { ...g, member: !!me, manage: !!me?.is_owner || user.is_system_admin, members, max: MAX_MEMBERS };
}

// Only people the person knows (services/chat.js); for an administrator, everyone who takes part in conversations.
async function add(db, user, g, ids, owner = null) {
  const people = (await db.query(`SELECT u.id, u.full_name FROM users me JOIN users u ON u.id = ANY($3) WHERE me.id = $1 AND (u.id = $1 OR (${KNOWS})) ORDER BY u.id`, [user.id, await rolesWith('chat.use'), ids])).rows;
  if (people.length !== ids.length) throw notFound('user_not_found');
  const { n } = await one(db, 'SELECT count(*)::int AS n FROM chat_group_members WHERE group_id = $1 AND NOT (user_id = ANY($2))', [g.id, ids]);
  if (n + ids.length > MAX_MEMBERS) throw conflict('group_full', { max: MAX_MEMBERS });
  // what was written before they came stays unseen
  const added = (await db.query(`INSERT INTO chat_group_members(group_id, user_id, is_owner, from_id) SELECT $1, u, u IS NOT DISTINCT FROM $3::int, (SELECT coalesce(max(id), 0) FROM messages WHERE group_id = $1)
    FROM unnest($2::int[]) u ON CONFLICT DO NOTHING RETURNING user_id`, [g.id, ids, owner])).rows.map(r => r.user_id);
  return people.filter(p => added.includes(p.id));
}

// owner: another person than the one who makes it (administrators, who then need not be a member)
export async function createGroup(db, req, { name, members = [], post = 'all', owner }) {
  const { user } = req, first = owner ?? user.id;
  const g = await one(db, 'INSERT INTO chat_groups(name, post, created_by) VALUES ($1,$2,$3) RETURNING id, name, post', [name, post, user.id]);
  const people = await add(db, user, g, [...new Set([first, ...members])], first);
  await record(db, req, 'create', g, { after: { name, post, members: people.map(p => p.full_name) } });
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
  await db.query('DELETE FROM chat_group_members WHERE group_id = $1 AND user_id = $2', [id, userId]);
  await db.query('DELETE FROM chat_reads WHERE group_id = $1 AND user_id = $2', [id, userId]);
  if (m.is_owner && !(await otherOwner(db, id, userId))) await db.query(`UPDATE chat_group_members SET is_owner = true WHERE group_id = $1 AND user_id =
    (SELECT user_id FROM chat_group_members WHERE group_id = $1 ORDER BY joined_at, user_id LIMIT 1)`, [id]);
  await db.query('UPDATE chat_groups g SET archived_at = now() WHERE id = $1 AND archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM chat_group_members WHERE group_id = g.id)', [id]);
  await record(db, req, 'remove', g, { before: { member: m.full_name } }, 'group_member');
  return g;
}
