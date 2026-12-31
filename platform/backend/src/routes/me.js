// The signed-in person's own work and notifications, across their projects.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { loadCalendar, today } from '../services/calendar.js';
import { TASK_LABELS } from '../services/labels.js';
import { openStream } from '../services/live.js';
import { listNotifications, markRead, unreadCount } from '../services/notifications.js';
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

r.get('/notifications', async (req, res) => res.json({ rows: await listNotifications(req.user.id, { unread: req.query.unread === '1' }) }));
r.get('/notifications/count', async (req, res) => res.json({ unread: await unreadCount(req.user.id) }));
// up_to: everything up to this one; ids: these. What arrived since the person looked stays unread.
r.post('/notifications/read', async (req, res) => {
  const upTo = Number.isInteger(req.body?.up_to) ? Math.max(0, Math.min(req.body.up_to, 2147483647)) : 0;
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(n => Number.isInteger(n) && n > 0 && n <= 2147483647).slice(0, 200) : [];
  await markRead(req.user.id, { upTo, ids });
  res.json({ ok: true });
});

export default r;
