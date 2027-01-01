// The signed-in person's own work and notifications, across their projects.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { loadCalendars, today } from '../services/calendar.js';
import { TASK_LABELS } from '../services/labels.js';
import { openStream } from '../services/live.js';
import { CHOICES, GROUPS, prefsOf } from '../services/mail.js';
import { mailSettings } from '../services/mailer.js';
import { listNotifications, markRead, unreadCount } from '../services/notifications.js';
import { taskSchedule } from '../services/schedule.js';
import { LIVE_TASKS } from '../services/structure.js';
import { oneOf, parse } from '../utils/http.js';

const r = Router();

r.get('/tasks', async (req, res) => {
  // assignee_id references project_members, so an assigned task is always in a project of the person
  const rows = (await query(`SELECT t.id, t.number, t.priority, t.type, ${TASK_LABELS}, t.project_id, t.component_id, t.title_ar, t.title_en, t.percent, t.test_status, t.planned_start, t.planned_due, t.actual_done,
      c.name_ar AS component_ar, c.name_en AS component_en, p.name_ar AS project_ar, p.name_en AS project_en, p.code AS project_code
    ${LIVE_TASKS} AND t.assignee_id = $1 AND t.percent < 100 AND p.status IN ('planning', 'active')
    ORDER BY t.planned_due NULLS LAST, t.id LIMIT 500`, [req.user.id])).rows;
  const cals = await loadCalendars({ query }, [...new Set(rows.map(t => t.project_id))]), day = today();
  res.json({ tasks: rows.map(t => ({ ...t, schedule: taskSchedule(t, cals.of(t.project_id, req.user.id), day) })) });
});

r.get('/live', openStream);

r.get('/notifications', async (req, res) => res.json({ rows: await listNotifications(req.user, { unread: req.query.unread === '1' }) }));
r.get('/notifications/count', async (req, res) => res.json({ unread: await unreadCount(req.user) }));
// up_to: everything up to this one; ids: these. What arrived since the person looked stays unread.
r.post('/notifications/read', async (req, res) => {
  const upTo = Number.isInteger(req.body?.up_to) ? Math.max(0, Math.min(req.body.up_to, 2147483647)) : 0;
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(n => Number.isInteger(n) && n > 0 && n <= 2147483647).slice(0, 200) : [];
  await markRead(req.user.id, { upTo, ids });
  res.json({ ok: true });
});

// What of the news also comes by email. The address itself is the administrator's to change.
r.get('/email', async (req, res) => {
  const u = (await query('SELECT email, email_prefs FROM users WHERE id = $1', [req.user.id])).rows[0], s = await mailSettings();
  res.json({ enabled: s.enabled, digest_hour: s.digest_hour, address: u.email, prefs: prefsOf(u.email_prefs) });
});
r.patch('/email', async (req, res) => {
  const f = parse(req.body, Object.fromEntries(Object.keys(GROUPS).map(g => [g, oneOf(CHOICES)])));
  await query('UPDATE users SET email_prefs = email_prefs || $2 WHERE id = $1', [req.user.id, JSON.stringify(f)]);
  res.json({ ok: true });
});

export default r;
