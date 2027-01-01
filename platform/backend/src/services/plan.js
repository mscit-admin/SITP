// Dependencies of ONE project, and the data behind its board and Gantt chart.
import { conflict, notFound } from '../utils/http.js';
import { stageOf } from './board.js';
import { loadCalendars, today } from './calendar.js';
import { columnOf, columnsOf, revisionOf } from './columns.js';
import { criticalPath } from './critical.js';
import { labelsByTask } from './labels.js';
import { milestoneSchedule, taskSchedule } from './schedule.js';
import { datesConflict } from './shift.js';
import { LIVE_TASKS } from './structure.js';

export { datesConflict };

const LOCK = 7203013;
// Replaces what a task depends on. Dependencies on archived tasks are not shown to the user, so they stay.
// → { before, after }: titles, for the audit trail; null when nothing changed
export async function setDependencies(db, projectId, taskId, ids) {
  // one at a time per project: two dependencies added together could close a circle that neither sees
  await db.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK, projectId]);
  const old = (await db.query(`SELECT t.id, t.title_ar ${LIVE_TASKS} AND t.project_id = $1
    AND t.id IN (SELECT depends_on_id FROM task_dependencies WHERE project_id = $1 AND task_id = $2) ORDER BY t.id`, [projectId, taskId])).rows;
  const now = (await db.query(`SELECT t.id, t.title_ar ${LIVE_TASKS} AND t.project_id = $1 AND t.id = ANY($2) ORDER BY t.id`, [projectId, ids])).rows;
  if (now.length !== ids.length) throw notFound('task_not_found');
  if (String(old.map(x => x.id)) === String(now.map(x => x.id))) return null;
  await db.query('DELETE FROM task_dependencies WHERE project_id = $1 AND task_id = $2 AND depends_on_id = ANY($3)', [projectId, taskId, old.map(x => x.id)]);
  const circle = (await db.query(`WITH RECURSIVE up(id) AS (
      SELECT unnest($3::int[]) UNION SELECT d.depends_on_id FROM task_dependencies d JOIN up ON d.task_id = up.id WHERE d.project_id = $1)
    SELECT 1 FROM up WHERE id = $2`, [projectId, taskId, ids])).rows[0];
  if (circle) throw conflict('dependency_circle');
  await db.query('INSERT INTO task_dependencies(project_id, task_id, depends_on_id) SELECT $1, $2, unnest($3::int[])', [projectId, taskId, ids]);
  return { before: { depends_on: old.map(x => x.title_ar) }, after: { depends_on: now.map(x => x.title_ar) } };
}

// The live tasks with their dates and the dependencies, as services/shift.js takes them
export const datesOf = async (db, projectId) => ({
  tasks: (await db.query(`SELECT t.id, t.version, t.percent, t.assignee_id, t.planned_start, t.planned_due ${LIVE_TASKS} AND t.project_id = $1`, [projectId])).rows,
  dependencies: (await db.query('SELECT task_id, depends_on_id FROM task_dependencies WHERE project_id = $1', [projectId])).rows,
});

// Live tasks with their column, schedule state and dependencies; milestones; the days off of the project, and the weekly ones
// of the people whose days differ from them.
export async function planOf(db, projectId) {
  const cals = await loadCalendars(db, [projectId]), cal = cals.of(projectId), day = today(), columns = await columnsOf(db, projectId);
  const tasks = (await db.query(`SELECT t.*, u.full_name AS assignee_name ${LIVE_TASKS.replace('WHERE', 'LEFT JOIN users u ON u.id = t.assignee_id WHERE')}
    AND t.project_id = $1 ORDER BY g.sort, g.id, c.sort, c.id, t.sort, t.id`, [projectId])).rows;
  const by = new Map(tasks.map(t => [t.id, t])), labels = await labelsByTask(db, projectId);
  const deps = (await db.query('SELECT task_id, depends_on_id FROM task_dependencies WHERE project_id = $1', [projectId])).rows
    .filter(d => by.has(d.task_id) && by.has(d.depends_on_id))
    .map(d => ({ ...d, conflict: datesConflict(by.get(d.task_id), by.get(d.depends_on_id)) }));
  const { tasks: slack, links, ...critical } = criticalPath(tasks, deps, cal, day);
  const mine = Map.groupBy(deps, d => d.task_id);
  const milestones = (await db.query(`SELECT id, name_ar, name_en, due_date, done_date FROM milestones
    WHERE project_id = $1 AND archived_at IS NULL ORDER BY due_date, id`, [projectId])).rows;
  return {
    today: day, dependencies: deps.map(d => ({ ...d, critical: links.has(d) })), critical_path: { ...critical, links: links.size }, columns, columns_revision: revisionOf(columns),
    tasks: tasks.map(({ project_id, archived_at, updated_at, board_column_id, ...t }) => {
      const before = (mine.get(t.id) ?? []).map(d => by.get(d.depends_on_id));
      const stage = stageOf(t);
      return { ...t, path: slack.get(t.id) ?? null, labels: labels.get(t.id) ?? [], stage, column: columnOf(columns, { board_column_id }, stage).key, schedule: taskSchedule(t, cals.of(projectId, t.assignee_id), day), waiting: t.percent === 100 ? 0 : before.filter(b => b.percent < 100).length,
        depends_on: before.map(b => ({ id: b.id, title_ar: b.title_ar, title_en: b.title_en })) };
    }),
    milestones: milestones.map(m => ({ ...m, schedule: milestoneSchedule(m, cal, day) })),
    ...cals.days(projectId), people_off: Object.fromEntries([...cals.people(projectId)].map(([id, d]) => [id, d.weekend])),
  };
}
