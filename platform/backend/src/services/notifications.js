// In-app notifications. What a row says is read when it is shown, through the reader's CURRENT access: a person who
// left the project, or an archived item, shows nothing.
import { query, tx } from '../db/pool.js';
import { loadCalendar, today } from './calendar.js';
import { TASK_LABELS } from './labels.js';
import { milestoneSchedule, SOON, taskSchedule } from './schedule.js';
import { LIVE_TASKS, trees } from './structure.js';

const VISIBLE = `FROM notifications n
  JOIN projects p ON p.id = n.project_id AND p.status <> 'archived'
  LEFT JOIN project_members m ON m.project_id = n.project_id AND m.user_id = n.user_id
  JOIN users u ON u.id = n.user_id AND (u.is_system_admin OR m.role IN ('manager', 'member'))
  LEFT JOIN tasks t ON n.kind NOT LIKE 'milestone%' AND t.project_id = n.project_id AND t.id = n.entity_id AND t.archived_at IS NULL
  LEFT JOIN milestones s ON n.kind LIKE 'milestone%' AND s.project_id = n.project_id AND s.id = n.entity_id AND s.archived_at IS NULL
  WHERE n.user_id = $1 AND (t.id IS NOT NULL OR s.id IS NOT NULL)`;

export const unreadCount = async userId => (await query(`SELECT count(*)::int AS n ${VISIBLE} AND n.read_at IS NULL`, [userId])).rows[0].n;
export const listNotifications = async userId => (await query(`SELECT n.id, n.kind, n.due, n.created_at, n.read_at IS NOT NULL AS read,
    n.project_id, p.name_ar AS project_ar, p.name_en AS project_en, p.code AS project_code, t.component_id, t.number, t.priority, t.type, ${TASK_LABELS},
    coalesce(t.title_ar, s.name_ar) AS name_ar, coalesce(t.title_en, s.name_en) AS name_en ${VISIBLE} ORDER BY n.id DESC LIMIT 100`, [userId])).rows;

export const notifyAssigned = (db, { projectId, taskId, userId }) =>
  db.query(`INSERT INTO notifications(user_id, project_id, kind, entity_id) VALUES ($1,$2,'assigned',$3)`, [userId, projectId, taskId]);

const LOCK = 7203012;
// Runs every hour (server.js): today's snapshot of each project, and alerts for dates that are near or over.
// Safe to repeat: a snapshot is overwritten, an alert exists once per person, item and date.
export const dailyWork = (day = today()) => tx(async db => {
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
  const cal = await loadCalendar(db), rows = [];
  const tasks = (await db.query(`SELECT t.id, t.project_id, t.assignee_id, t.percent, t.planned_start, t.planned_due, t.actual_done ${LIVE_TASKS}
    AND t.project_id = ANY($1) AND t.percent < 100 AND t.planned_due IS NOT NULL AND t.assignee_id IS NOT NULL`, [active])).rows;
  for (const t of tasks) {
    const s = taskSchedule(t, cal, day);
    const kind = s.late ? 'overdue' : s.remaining <= SOON ? 'due_soon' : null;
    if (kind) rows.push([t.assignee_id, t.project_id, kind, t.id, t.planned_due]);
  }
  const milestones = (await db.query(`SELECT s.*, m.user_id FROM milestones s JOIN project_members m ON m.project_id = s.project_id AND m.role = 'manager'
    WHERE s.project_id = ANY($1) AND s.archived_at IS NULL AND s.done_date IS NULL`, [active])).rows;
  for (const m of milestones) {
    const s = milestoneSchedule(m, cal, day);
    if (s.state !== 'upcoming') rows.push([m.user_id, m.project_id, 'milestone_' + s.state, m.id, m.due_date]);
  }
  let alerts = 0;
  for (const r of rows) alerts += (await db.query(`INSERT INTO notifications(user_id, project_id, kind, entity_id, due) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT DO NOTHING`, r)).rowCount;
  return { snapshots, alerts };
});

// When the hourly run last took place in this process, for the system status page. The error text stays in the log.
export const hourly = { last_run_at: null, last_ok_at: null, outcome: null, result: null };      // outcome: ok | skipped | failed
export async function runHourly(work = dailyWork) {
  try {
    const result = await work();                       // null: another process was doing the same work
    Object.assign(hourly, { outcome: result ? 'ok' : 'skipped', result });
    if (result) hourly.last_ok_at = new Date();
    return result;
  } catch (e) {
    Object.assign(hourly, { outcome: 'failed', result: null });
    throw e;
  } finally { hourly.last_run_at = new Date(); }
}
