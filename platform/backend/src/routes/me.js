// The signed-in person's own work and notifications, across their projects.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { loadCalendar, today } from '../services/calendar.js';
import { TASK_LABELS } from '../services/labels.js';
import { openStream } from '../services/live.js';
import { listNotifications, unreadCount } from '../services/notifications.js';
import { taskSchedule } from '../services/schedule.js';
import { LIVE_TASKS } from '../services/structure.js';

const r = Router();

r.get('/tasks', async (req, res) => {
  const cal = await loadCalendar({ query }), day = today();
  // assignee_id references project_members, so an assigned task is always in a project of the person
  const rows = (await query(`SELECT t.id, t.number, t.priority, t.type, ${TASK_LABELS}, t.project_id, t.component_id, t.title_ar, t.title_en, t.percent, t.test_status, t.planned_start, t.planned_due, t.actual_done,
      c.name_ar AS component_ar, c.name_en AS component_en, p.name_ar AS project_ar, p.name_en AS project_en, p.code AS project_code
    ${LIVE_TASKS} AND t.assignee_id = $1 AND t.percent < 100 AND p.status IN ('planning', 'active')
    ORDER BY t.planned_due NULLS LAST, t.id LIMIT 500`, [req.user.id])).rows;
  res.json({ tasks: rows.map(t => ({ ...t, schedule: taskSchedule(t, cal, day) })) });
});

r.get('/live', openStream);

r.get('/notifications', async (req, res) => res.json({ rows: await listNotifications(req.user.id) }));
r.get('/notifications/count', async (req, res) => res.json({ unread: await unreadCount(req.user.id) }));
// everything up to the newest one the person has seen; what arrived since stays unread
r.post('/notifications/read', async (req, res) => {
  const upTo = Number.isInteger(req.body?.up_to) ? Math.min(req.body.up_to, 2147483647) : 0;
  await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id <= $2 AND read_at IS NULL', [req.user.id, upTo]);
  res.json({ ok: true });
});

export default r;
