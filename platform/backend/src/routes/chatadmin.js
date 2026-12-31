// System administrators only: /api/chat-admin — the rules of conversations, the people under them, and every channel and
// group. It shows how many messages there are and when the last one came, never what they say. It keeps working while
// conversations are turned off. Channels are changed through the routes of their project (routes/channels.js), roles
// through /api/permissions.
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { requireAdmin } from '../middleware/auth.js';
import { rolesWith } from '../services/access.js';
import { contacts, TAKES_PART } from '../services/chat.js';
import { ACCESS, chatSettings, DEFAULTS, GROUPS_BY, KEY } from '../services/chatrules.js';
import { signal } from '../services/live.js';
import { audit, diff } from '../services/logs.js';
import { saveSettings } from '../services/settings.js';
import { bool, conflict, idParam, integer, notFound, oneOf, parse, str } from '../utils/http.js';
import { groupRoutes } from './groups.js';

const r = Router();
r.use(requireAdmin);

const SPEC = { enabled: bool, direct: bool, groups_by: oneOf(GROUPS_BY), change_minutes: integer(0, 10080) };
r.get('/settings', async (req, res) => res.json({ settings: await chatSettings(), defaults: DEFAULTS }));
r.patch('/settings', async (req, res) => {
  await saveSettings(req, KEY, DEFAULTS, parse(req.body, SPEC));
  signal((await query('SELECT id FROM users WHERE is_active')).rows.map(u => u.id), 'chat');
  res.json({ settings: await chatSettings(), defaults: DEFAULTS });
});

// takes_part: false for those whose only roles have no conversations (clients), whatever is set here
r.get('/users', async (req, res) => {
  res.json({ users: (await query(`SELECT u.id, u.username, u.full_name, u.email, u.employee_no, u.phone, u.job_title, u.department, u.is_system_admin, coalesce(c.access, 'normal') AS access, coalesce(c.direct, true) AS direct,
      ${TAKES_PART('u')} OR coalesce(c.access, 'normal') = 'blocked' AS takes_part, (SELECT count(*)::int FROM chat_group_members g WHERE g.user_id = u.id) AS groups
    FROM users u LEFT JOIN chat_users c ON c.user_id = u.id WHERE u.is_active AND $1::int IS NULL ORDER BY u.full_name, u.id`, [null, await rolesWith('chat.use')])).rows });
});
r.patch('/users/:id', async (req, res) => {
  const userId = idParam(req.params.id), f = parse(req.body, { access: oneOf(ACCESS), direct: bool });
  await tx(async db => {
    const u = (await db.query('SELECT username, is_system_admin FROM users WHERE id = $1 FOR UPDATE', [userId])).rows[0];
    if (!u) throw notFound('user_not_found');
    if (u.is_system_admin) throw conflict('chat_admin_free');
    const old = (await db.query('SELECT access, direct FROM chat_users WHERE user_id = $1', [userId])).rows[0] ?? { access: 'normal', direct: true }, change = diff(old, f), now = { ...old, ...f };
    if (!change) return;
    await db.query('INSERT INTO chat_users(user_id, access, direct) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET access = EXCLUDED.access, direct = EXCLUDED.direct', [userId, now.access, now.direct]);
    const words = ({ access, direct }) => ({ ...(access === undefined ? {} : { chat_access: access }), ...(direct === undefined ? {} : { chat_direct: direct }) });
    await audit(db, req, { action: 'update', entity: 'chat_user', entityId: userId, label: u.username, before: words(change.before), after: words(change.after) });
  });
  signal([userId], 'chat');
  res.json({ ok: true });
});

const STATS = where => `(SELECT count(*)::int FROM messages x WHERE ${where} AND x.deleted_at IS NULL) AS messages, (SELECT x.created_at FROM messages x WHERE ${where} ORDER BY x.id DESC LIMIT 1) AS last_at`;
r.get('/channels', async (req, res) => {
  res.json({ channels: (await query(`SELECT c.id, c.name, c.is_general, c.post, c.archived_at IS NOT NULL AS archived, c.project_id, p.code, p.name_ar, p.name_en, p.status = 'archived' AS project_archived,
      ${STATS('x.project_id = c.project_id AND x.channel_id = c.id')} FROM channels c JOIN projects p ON p.id = c.project_id ORDER BY (p.status = 'archived'), p.code, c.is_general DESC, lower(c.name), c.id`)).rows });
});
r.get('/groups', async (req, res) => {
  res.json({ groups: (await query(`SELECT g.id, g.name, g.post, g.archived_at IS NOT NULL AS archived, g.created_at, g.project_id, p.code, p.name_ar, p.name_en, coalesce(p.status = 'archived', false) AS project_archived, (SELECT count(*)::int FROM chat_group_members m WHERE m.group_id = g.id) AS members,
      (SELECT coalesce(json_agg(u.full_name ORDER BY u.full_name), '[]') FROM chat_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = g.id AND m.is_owner) AS owners,
      ${STATS('x.group_id = g.id')} FROM chat_groups g LEFT JOIN projects p ON p.id = g.project_id ORDER BY (g.archived_at IS NOT NULL), lower(g.name), g.id`)).rows });
});
r.get('/people', async (req, res) => res.json(await contacts(req.user, str(req.query.q, 60).replaceAll('\0', ''), { group: true, project: req.query.project === undefined ? null : idParam(req.query.project) })));
groupRoutes(r);

export default r;
