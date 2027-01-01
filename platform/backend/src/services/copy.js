// A new project made from another one: its structure, its tasks without their progress, and what else was asked for.
// Nothing of the source is locked. One statement reads all of it, so it sees one moment of the source, and everything it
// writes carries the new project's id and new ids only.
import { bad } from '../utils/http.js';
import { addDays, loadCalendars } from './calendar.js';
import { audit } from './logs.js';

// Moves dates from a project that began on `from` to one that begins on `to`, counted in working days: what lasted 5 working
// days still does, nothing starts or ends on a day off, and of two dates the earlier one never becomes the later one.
// cal counts the old dates, target the new ones (the exceptions of a project stay with its dates).
// → ({ start, due }) → { start, due }, either of them may be null
export function dateShift(cal, from, to, target = cal) {
  const next = (d, c = cal) => c.after(addDays(d, -1), 1);        // d itself when it is a working day
  const base = next(from), ahead = [next(to, target)], behind = [ahead[0]];
  const index = d => (d >= base ? cal.count(base, d) - 1 : 1 - cal.count(d, base));
  const place = n => {
    while (ahead.length <= n) ahead.push(target.after(ahead.at(-1), 1));
    while (behind.length <= -n) behind.push(target.lastWorkingDay(addDays(behind.at(-1), -1)));
    return n < 0 ? behind[-n] : ahead[n];
  };
  return ({ start, due }) => {
    const s = start && index(next(start));
    let e = due && index(cal.lastWorkingDay(due));       // work due on a day off was due by the working day before
    if (start && due) e = Math.max(e, s);                // but not before its start (a task that lay within days off),
    else if (due && due >= from) e = Math.max(e, 0);     // nor before the beginning of the project
    return { start: start ? place(s) : null, due: due ? place(e) : null };
  };
}

const newId = table => `nextval(pg_get_serial_sequence('${table}', 'id'))::int AS new_id`;
// $1 the source, $2 the new project, $3 … what to take along. The rows are numbered in the order of the structure, so that ids
// and task numbers (given by a trigger) follow it. An assignee follows the task, as after every assignment.
const COPY = `WITH
  m AS MATERIALIZED (SELECT m.user_id, m.role, m.weekend, u.username FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 AND u.is_active AND $3),
  g AS MATERIALIZED (SELECT x.*, row_number() OVER () AS at, ${newId('groups')} FROM (SELECT * FROM groups WHERE project_id = $1 AND archived_at IS NULL ORDER BY sort, id) x),
  c AS MATERIALIZED (SELECT x.*, row_number() OVER () AS at, ${newId('components')} FROM (SELECT c.*, g.new_id AS new_group FROM components c JOIN g ON g.id = c.group_id
    WHERE c.project_id = $1 AND c.archived_at IS NULL ORDER BY g.at, c.sort, c.id) x),
  t AS MATERIALIZED (SELECT x.*, ${newId('tasks')} FROM (SELECT t.id, c.new_id AS new_component, t.title_ar, t.title_en, t.description, t.weight, t.sort, t.priority, t.type, t.effort_hours,
      CASE WHEN $5 THEN t.planned_start END AS planned_start, CASE WHEN $5 THEN t.planned_due END AS planned_due, m.user_id AS assignee
    FROM tasks t JOIN c ON c.id = t.component_id LEFT JOIN m ON $4 AND m.user_id = t.assignee_id AND m.role IN ('manager', 'member')
    WHERE t.project_id = $1 AND t.archived_at IS NULL ORDER BY c.at, t.sort, t.id) x),
  l AS MATERIALIZED (SELECT x.*, ${newId('labels')} FROM (SELECT * FROM labels WHERE project_id = $1 AND $6 ORDER BY id) x),
  members AS (INSERT INTO project_members(project_id, user_id, role, weekend) SELECT $2, user_id, role, weekend FROM m RETURNING 1),
  week AS (INSERT INTO project_weeks(project_id, weekend) SELECT $2, weekend FROM project_weeks WHERE project_id = $1 RETURNING weekend),
  groups_ AS (INSERT INTO groups(id, project_id, name_ar, name_en, weight, sort) OVERRIDING SYSTEM VALUE SELECT new_id, $2, name_ar, name_en, weight, sort FROM g RETURNING 1),
  components_ AS (INSERT INTO components(id, project_id, group_id, name_ar, name_en, weight, sort) OVERRIDING SYSTEM VALUE SELECT new_id, $2, new_group, name_ar, name_en, weight, sort FROM c RETURNING 1),
  tasks_ AS (INSERT INTO tasks(id, project_id, component_id, title_ar, title_en, description, weight, sort, priority, type, effort_hours, planned_start, planned_due, assignee_id) OVERRIDING SYSTEM VALUE
    SELECT new_id, $2, new_component, title_ar, title_en, description, weight, sort, priority, type, effort_hours, planned_start, planned_due, assignee FROM t ORDER BY new_id RETURNING assignee_id),
  watchers AS (INSERT INTO task_watchers(project_id, task_id, user_id, watching) SELECT $2, new_id, assignee, true FROM t WHERE assignee IS NOT NULL),
  dependencies AS (INSERT INTO task_dependencies(project_id, task_id, depends_on_id) SELECT $2, a.new_id, b.new_id
    FROM task_dependencies d JOIN t a ON a.id = d.task_id JOIN t b ON b.id = d.depends_on_id WHERE d.project_id = $1 RETURNING 1),
  labels_ AS (INSERT INTO labels(id, project_id, name, color) OVERRIDING SYSTEM VALUE SELECT new_id, $2, name, color FROM l RETURNING 1),
  labelled AS (INSERT INTO task_labels(project_id, task_id, label_id) SELECT $2, t.new_id, l.new_id FROM task_labels x JOIN t ON t.id = x.task_id JOIN l ON l.id = x.label_id WHERE x.project_id = $1),
  columns_ AS (INSERT INTO board_columns(project_id, stage, name_ar, name_en, sort) SELECT $2, stage, name_ar, name_en, sort FROM board_columns WHERE project_id = $1 AND $7 ORDER BY sort, id RETURNING 1),
  items AS (INSERT INTO checklist_items(project_id, task_id, text, sort) SELECT $2, t.new_id, i.text, i.sort FROM checklist_items i JOIN t ON t.id = i.task_id WHERE i.project_id = $1 AND $8 ORDER BY t.new_id, i.sort, i.id RETURNING 1),
  milestones_ AS (INSERT INTO milestones(project_id, name_ar, name_en, due_date) SELECT $2, name_ar, name_en, due_date FROM milestones WHERE project_id = $1 AND archived_at IS NULL AND $5 AND $9 ORDER BY due_date, id RETURNING 1)
SELECT (SELECT count(*) FROM groups_) AS groups, (SELECT count(*) FROM components_) AS components, (SELECT count(*) FROM tasks_) AS tasks, (SELECT count(*) FROM dependencies) AS dependencies,
  (SELECT count(*) FROM members) AS members, (SELECT count(assignee_id) FROM tasks_) AS assigned, (SELECT count(*) FROM labels_) AS copied_labels, (SELECT count(*) FROM columns_) AS board_columns,
  (SELECT count(*) FROM items) AS checklist_items, (SELECT count(*) FROM milestones_) AS milestones,
  (SELECT weekend FROM week) AS weekend, (SELECT count(weekend) FROM m) AS agreed_weeks, (SELECT coalesce(json_agg(json_build_object('role', role, 'username', username) ORDER BY username), '[]') FROM m) AS people`;

// The dates were copied as they are: here they move, each different pair once. → the new due date of the project
async function moveDates(db, projectId, sourceId, source, to) {
  const pairs = (await db.query(`SELECT planned_start AS start, planned_due AS due FROM tasks WHERE project_id = $1 AND coalesce(planned_start, planned_due) IS NOT NULL
    UNION SELECT NULL, due_date FROM milestones WHERE project_id = $1`, [projectId])).rows;
  const from = source.start_date ?? pairs.flatMap(p => [p.start, p.due]).filter(Boolean).sort()[0];
  if (!from) return null;                                // a due date alone says nothing about when the work began
  const cals = await loadCalendars(db, [sourceId, projectId]), shift = dateShift(cals.of(sourceId), from, to, cals.of(projectId)), moved = pairs.map(p => { const n = shift(p); return { ...p, new_start: n.start, new_due: n.due }; });
  const { due } = shift({ start: null, due: source.due_date }), end = due && due < to ? to : due;
  if ([end, ...moved.flatMap(p => [p.new_start, p.new_due])].some(d => d && (d < '2000' || d >= '2100'))) throw bad('copy_dates_out_of_range');      // as utils/http.js
  await db.query(`UPDATE tasks t SET planned_start = x.new_start, planned_due = x.new_due FROM jsonb_to_recordset($2) AS x(start date, due date, new_start date, new_due date)
    WHERE t.project_id = $1 AND coalesce(t.planned_start, '-infinity') = coalesce(x.start, '-infinity') AND coalesce(t.planned_due, '-infinity') = coalesce(x.due, '-infinity')`, [projectId, JSON.stringify(moved)]);
  await db.query(`UPDATE milestones m SET due_date = x.new_due FROM jsonb_to_recordset($2) AS x(start date, due date, new_due date)
    WHERE m.project_id = $1 AND x.start IS NULL AND m.due_date = x.due`, [projectId, JSON.stringify(moved)]);
  return end;
}

// fields: code, names and start date of the new project; take: what to take along. → { project, copied: counts }
export async function copyProject(db, req, sourceId, fields, take) {
  const source = (await db.query('SELECT code, description, labels, approval_required, start_date, due_date FROM projects WHERE id = $1', [sourceId])).rows[0];
  const start = fields.start_date ?? null, dates = take.dates && !!start;
  const own = { ...fields, description: source.description, labels: source.labels, approval_required: source.approval_required, start_date: start };
  const { id } = (await db.query(`INSERT INTO projects(code, name_ar, name_en, description, labels, approval_required, start_date) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [own.code, own.name_ar, own.name_en, own.description, own.labels, own.approval_required, own.start_date])).rows[0];
  // 5000 tasks: 0.6 s with these, 2 to 6 s without. The planner takes the rows of a step within the statement for one or two
  // and would compare every task with every other one; the price it then puts on what is left would start the compiler, a
  // second for any project; and the checks of the foreign keys may be planned in this connection since the tables were small.
  await db.query('SET LOCAL enable_nestloop = off; SET LOCAL jit = off; DISCARD PLANS');
  const { people, weekend, agreed_weeks, ...copied } = (await db.query(COPY, [sourceId, id, take.members, take.assignees, dates, take.labels, take.columns, take.checklists, take.milestones])).rows[0];
  const due = dates ? await moveDates(db, id, sourceId, source, start) : null;
  const project = (await db.query('UPDATE projects SET due_date = $2 WHERE id = $1 RETURNING *', [id, due])).rows[0];
  const named = role => people.filter(p => p.role === role).map(p => p.username);
  const row = { projectId: id, entity: 'project', entityId: id, label: project.name_ar };
  // The creation as always, with who got access. The copied items have no rows of their own: nobody decided about them one by
  // one, this row says where all of them came from, and thousands of rows would hold up every other change meanwhile.
  await audit(db, req, { ...row, action: 'create', after: { ...own, due_date: due, ...(weekend ? { weekend } : {}), ...Object.fromEntries(['manager', 'member', 'observer', 'client'].map(r => [r + 's', named(r)]).filter(([r, l]) => r === 'managers' || l.length)) } });
  await audit(db, req, { ...row, action: 'copy', after: { copied_from: source.code, ...Object.fromEntries(Object.entries({ ...copied, agreed_weeks }).filter(([, n]) => n)) } });
  return { project, copied };
}
