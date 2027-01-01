// In-app notifications. What a row says is read when it is shown, through the reader's CURRENT access: a person who
// left the project shows nothing, nor does a date or an assignment of an archived item.
import { query, tx } from '../db/pool.js';
import { rolesWith } from './access.js';
import { DECIDES } from './attendance.js';
import { chatOf } from './chatrules.js';
import { loadCalendars, today } from './calendar.js';
import { TASK_LABELS } from './labels.js';
import { takesPart } from './chat.js';
import { signal } from './live.js';
import { milestoneSchedule, SOON, taskSchedule } from './schedule.js';
import { LIVE_TASKS, trees } from './structure.js';

// $1 the reader, $2 and $3 the roles that see tasks and that take part in conversations (none when these are closed to the
// reader), $4 whether they are open. Notes and changes of an archived
// task stay, because its page does, and the archiving itself is one of them. A request for approval is news only while it is
// open, for those who may approve ($5); its decision, for the requester. A request for leave the same way, without a project.
const TALK = `n.kind IN ('mention', 'note', 'change')`;
const DECIDED = `n.kind IN ('request_approved', 'request_rejected')`;
const ALONE = `(n.kind = 'group_mention' OR n.kind LIKE 'leave%')`;
const VISIBLE = `FROM notifications n
  LEFT JOIN projects p ON p.id = n.project_id AND p.status <> 'archived'
  LEFT JOIN project_members m ON m.project_id = n.project_id AND m.user_id = n.user_id
  LEFT JOIN messages h ON n.kind = 'group_mention' AND h.id = n.entity_id AND h.deleted_at IS NULL
  LEFT JOIN chat_group_members gm ON gm.group_id = h.group_id AND gm.user_id = n.user_id AND h.id > gm.from_id
  JOIN users u ON u.id = n.user_id AND (${ALONE} OR p.id IS NOT NULL) AND (u.is_system_admin OR ${ALONE} OR CASE WHEN n.kind = 'project_added' THEN m.role IS NOT NULL WHEN n.kind = 'request_asked' THEN m.role = ANY($5) WHEN ${TALK} OR ${DECIDED} THEN m.role = ANY($2) WHEN n.kind = 'chat_mention' THEN m.role = ANY($3) ELSE m.role IN ('manager', 'member') END)
  LEFT JOIN leave_requests l ON n.kind LIKE 'leave%' AND l.id = n.entity_id AND CASE n.kind WHEN 'leave_asked' THEN l.status = 'asked' AND EXISTS (SELECT 1 FROM users o WHERE o.id = l.user_id AND ${DECIDES('o', 'u.id', 'u.is_system_admin')})
    WHEN 'leave_approved' THEN l.user_id = u.id AND l.status = 'approved' ELSE l.user_id = u.id AND l.status IN ('rejected', 'cancelled') END
  LEFT JOIN chat_groups gr ON gr.id = gm.group_id AND (gr.project_id IS NULL OR EXISTS (SELECT 1 FROM projects gp LEFT JOIN project_members k ON k.project_id = gp.id AND k.user_id = n.user_id
    WHERE gp.id = gr.project_id AND gp.status <> 'archived' AND (u.is_system_admin OR k.role = ANY($3))))
  LEFT JOIN change_requests q ON n.kind LIKE 'request%' AND q.project_id = n.project_id AND q.id = n.entity_id AND (n.kind <> 'request_asked' OR q.status = 'open')
  LEFT JOIN tasks t ON n.kind NOT LIKE 'milestone%' AND n.kind NOT IN ('chat_mention', 'group_mention', 'project_added') AND t.project_id = n.project_id AND t.id = CASE WHEN n.kind LIKE 'request%' THEN q.task_id ELSE n.entity_id END AND (t.archived_at IS NULL OR ${TALK} OR ${DECIDED})
  LEFT JOIN milestones s ON n.kind LIKE 'milestone%' AND s.project_id = n.project_id AND s.id = n.entity_id AND s.archived_at IS NULL
  LEFT JOIN messages g ON n.kind = 'chat_mention' AND g.project_id = n.project_id AND g.id = n.entity_id AND g.deleted_at IS NULL
  LEFT JOIN channels c ON c.project_id = g.project_id AND c.id = g.channel_id
  LEFT JOIN users a ON a.id = n.actor_id
  WHERE n.user_id = $1 AND (n.kind = 'project_added' OR t.id IS NOT NULL OR s.id IS NOT NULL OR l.id IS NOT NULL OR (c.id IS NOT NULL AND $4) OR (gr.id IS NOT NULL AND $4))`;
const reader = async user => [user.id, await rolesWith('task.view'), await rolesWith('chat.use'), (await chatOf(user)).open && await takesPart(user.id), await rolesWith('task.approve')];

export const unreadCount = async user => (await query(`SELECT count(*)::int AS n ${VISIBLE} AND n.read_at IS NULL`, await reader(user))).rows[0].n;
export const listNotifications = async (user, { unread = false, toEmail = false } = {}) => (await query(`SELECT n.id, n.kind, n.due, n.created_at, n.read_at IS NOT NULL AS read,
    n.times, n.detail AS fields, CASE WHEN u.is_system_admin THEN 'admin' ELSE m.role END AS my_role, coalesce(q.reason, l.decision_note) AS reason, l.user_id AS leave_user_id, l.first_day, l.last_day, l.status AS leave_status, a.full_name AS actor, coalesce(g.id, h.id) AS message_id, gr.id AS group_id, gr.name AS group_name, c.id AS channel_id, c.name AS channel, c.is_general AS channel_general, t.archived_at IS NOT NULL AS archived,
    n.project_id, p.name_ar AS project_ar, p.name_en AS project_en, p.code AS project_code, t.component_id, t.number, t.priority, t.type, ${TASK_LABELS},
    coalesce(t.title_ar, s.name_ar) AS name_ar, coalesce(t.title_en, s.name_en) AS name_en ${VISIBLE} ${unread ? 'AND n.read_at IS NULL' : ''} ${toEmail ? `AND n.emailed_at IS NULL AND n.created_at > now() - interval '3 days'` : ''} ORDER BY n.id DESC LIMIT 100`, await reader(user))).rows;

// The rows of `ids`, and all up to `upTo`. News that came meanwhile has a new id and stays unread, also when it counts on in the same row.
export const markRead = (userId, { upTo = 0, ids = [] }) => query(`WITH x AS (SELECT id FROM notifications WHERE user_id = $1 AND read_at IS NULL AND (id <= $2 OR id = ANY($3))
    ORDER BY entity_id, kind FOR UPDATE)
  UPDATE notifications n SET read_at = now() FROM x WHERE n.id = x.id`, [userId, upTo, ids]);

const LOCK = 7203012;
// Runs every hour (server.js): today's snapshot of each project, and alerts for dates that are near or over.
// Safe to repeat: a snapshot is overwritten, an alert exists once per person, item and date.
export async function dailyWork(day = today()) {
  const told = new Set(), done = await tx(db => work(db, day, told));
  signal(told, 'notifications');
  return done;
}
async function work(db, day, told) {
  if (!(await db.query('SELECT pg_try_advisory_xact_lock($1) AS ok', [LOCK])).rows[0].ok) return null;
  const projects = (await db.query(`SELECT id, status FROM projects WHERE status <> 'archived'`)).rows;
  let snapshots = 0;
  for (const [id, tree] of await trees(db, projects.map(p => p.id))) {
    if (tree.pct === null) continue;
    snapshots += (await db.query(`INSERT INTO project_snapshots(project_id, day, pct) VALUES ($1,$2,$3)
      ON CONFLICT (project_id, day) DO UPDATE SET pct = EXCLUDED.pct`, [id, day, tree.pct])).rowCount;
  }

  // alerts only for work that is going on
  const active = projects.filter(p => ['planning', 'active'].includes(p.status)).map(p => p.id);
  const cals = await loadCalendars(db, active), rows = [];
  const tasks = (await db.query(`SELECT t.id, t.project_id, t.assignee_id, t.percent, t.planned_start, t.planned_due, t.actual_done ${LIVE_TASKS}
    AND t.project_id = ANY($1) AND t.percent < 100 AND t.planned_due IS NOT NULL AND t.assignee_id IS NOT NULL`, [active])).rows;
  for (const t of tasks) {
    const s = taskSchedule(t, cals.of(t.project_id, t.assignee_id), day);
    const kind = s.late ? 'overdue' : s.remaining <= SOON ? 'due_soon' : null;
    if (kind) rows.push([t.assignee_id, t.project_id, kind, t.id, t.planned_due]);
  }
  const milestones = (await db.query(`SELECT s.*, m.user_id FROM milestones s JOIN project_members m ON m.project_id = s.project_id AND m.role = 'manager'
    WHERE s.project_id = ANY($1) AND s.archived_at IS NULL AND s.done_date IS NULL`, [active])).rows;
  for (const m of milestones) {
    const s = milestoneSchedule(m, cals.of(m.project_id), day);
    if (s.state !== 'upcoming') rows.push([m.user_id, m.project_id, 'milestone_' + s.state, m.id, m.due_date]);
  }
  let alerts = 0;
  for (const r of rows) {
    const { rowCount } = await db.query(`INSERT INTO notifications(user_id, project_id, kind, entity_id, due) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT DO NOTHING`, r);
    if (rowCount) { alerts++; told.add(r[0]); }
  }
  return { snapshots, alerts };
}

// When the hourly run last took place in this process, for the system status page. The error text stays in the log.
export const hourly = { last_run_at: null, last_ok_at: null, outcome: null, result: null };      // outcome: ok | skipped | failed
export async function runHourly(run = dailyWork) {
  try {
    const result = await run();                       // null: another process was doing the same work
    Object.assign(hourly, { outcome: result ? 'ok' : 'skipped', result });
    if (result) hourly.last_ok_at = new Date();
    return result;
  } catch (e) {
    Object.assign(hourly, { outcome: 'failed', result: null });
    throw e;
  } finally { hourly.last_run_at = new Date(); }
}
