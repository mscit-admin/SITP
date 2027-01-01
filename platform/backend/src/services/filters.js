// The saved filters of ONE project: the fields of GET /tasks under a name, for one person or shared with the project.
import { conflict, forbidden, id, notFound, oneOf, text } from '../utils/http.js';
import { PRIORITIES, REVIEW, SCHEDULE, TEST, TYPES } from './structure.js';

// An address has digits where a body has numbers.
const ref = (v, f) => id(typeof v === 'string' && /^\d{1,10}$/.test(v) ? Number(v) : v, f);
// The fields that filter tasks, for the list (GET /tasks) and for what is saved. `me` is whoever uses the filter, so it is stored as it is.
export const RULES = {
  q: text(100, { required: true }), component_id: ref, assignee: (v, f) => (['me', 'none'].includes(v) ? v : ref(v, f)), priority: oneOf(PRIORITIES), type: oneOf(TYPES),
  label: ref, test_status: oneOf(TEST), review_status: oneOf(REVIEW), schedule: oneOf(SCHEDULE), archived: oneOf(['1']), sort: oneOf(['priority']),
};
// The board shows no archived tasks and has an order of its own. Every other filter serves both pages.
const onBoard = fields => !('archived' in fields) && !('sort' in fields);
export const BUILTIN = {
  my_open: { assignee: 'me', schedule: 'open' }, my_overdue: { assignee: 'me', schedule: 'overdue' }, overdue: { schedule: 'overdue' }, at_risk: { schedule: 'at_risk' },
  in_review: { review_status: 'in_review' }, unassigned: { assignee: 'none' }, no_date: { schedule: 'no_date' },
};
export const MAX = 30;                                   // personal ones of a person in a project, and shared ones of a project

// What the filters point at and still exists: a component that is not archived, a label, a person who may have tasks here.
// → { field: Map(id → its name) }
async function targets(db, projectId, list) {
  const ids = k => list.map(f => f[k]).filter(Number.isInteger), names = async (sql, k) => new Map((await db.query(sql, [projectId, ids(k)])).rows.map(r => [r.id, r.name]));
  return {
    component_id: await names(`SELECT c.id, c.name_ar AS name FROM components c JOIN groups g ON g.project_id = c.project_id AND g.id = c.group_id
      WHERE c.project_id = $1 AND c.id = ANY($2) AND c.archived_at IS NULL AND g.archived_at IS NULL`, 'component_id'),
    label: await names('SELECT id, name FROM labels WHERE project_id = $1 AND id = ANY($2)', 'label'),
    // also a disabled account: its tasks stay with it until somebody takes them over
    assignee: await names(`SELECT u.id, u.full_name AS name FROM project_members m JOIN users u ON u.id = m.user_id
      WHERE m.project_id = $1 AND m.user_id = ANY($2) AND m.role IN ('manager', 'member')`, 'assignee'),
  };
}
const missing = (fields, live) => Object.keys(live).filter(k => Number.isInteger(fields[k]) && !live[k].has(fields[k]));

// Checked here, at every reading, and not when a label or a person goes: whatever is taken away in whatever way, the filter still
// opens without that part, and it is whole again when the part comes back (a restored component, a returned member).
// gone: what was dropped. names: for values the page may not have in its lists.
export async function listFilters(db, projectId, user, canEdit) {
  const rows = (await db.query(`SELECT f.id, f.name, f.shared, f.fields, f.owner_id, u.full_name AS owner_name FROM saved_filters f JOIN users u ON u.id = f.owner_id
    WHERE f.project_id = $1 AND (f.shared OR f.owner_id = $2) ORDER BY f.shared, lower(f.name), f.id`, [projectId, user.id])).rows;
  const live = await targets(db, projectId, rows.map(r => r.fields));
  const filters = rows.map(({ owner_id, fields, ...r }) => {
    const lost = missing(fields, live), pick = keep => Object.fromEntries(Object.entries(fields).filter(([k]) => lost.includes(k) !== keep));
    const names = Object.fromEntries(['label', 'assignee'].filter(k => live[k].has(fields[k])).map(k => [k, live[k].get(fields[k])]));
    return { ...r, mine: owner_id === user.id, may_change: owner_id === user.id || canEdit, board: onBoard(fields), fields: pick(true), gone: pick(false), names };
  });
  const chosen = (await db.query('SELECT page, filter_id, builtin FROM filter_defaults WHERE project_id = $1 AND user_id = $2', [projectId, user.id])).rows;
  const defaults = { list: null, board: null };
  // one that is no longer shared, or no longer fits the board, is no default any more
  for (const d of chosen) if (d.builtin ? Object.hasOwn(BUILTIN, d.builtin) : filters.some(f => f.id === d.filter_id && (d.page === 'list' || f.board))) defaults[d.page] = d.builtin ?? d.filter_id;
  return { builtin: Object.entries(BUILTIN).map(([key, fields]) => ({ key, fields })), filters, defaults };
}

const LOCK = 7203024;
const lock = (db, projectId) => db.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK, projectId]);      // changes in a project take turns, so the limits hold
const unique = async run => {
  try { return (await run()).rows[0]; } catch (e) { throw e.constraint === 'saved_filters_name_key' ? conflict('filter_name_taken') : e; }
};
async function assertRoom(db, projectId, ownerId, shared) {
  const { n } = (await db.query(`SELECT count(*)::int AS n FROM saved_filters WHERE project_id = $1 AND shared = $2 AND (shared OR owner_id = $3)`, [projectId, shared, ownerId])).rows[0];
  if (n >= MAX) throw shared ? conflict('too_many_shared_filters', { max: MAX }) : conflict('too_many_filters', { max: MAX });
}
// A new filter does not point at something that is not there (or belongs to another project).
async function assertTargets(db, projectId, fields) {
  const [field] = missing(fields, await targets(db, projectId, [fields]));
  if (field) throw conflict('filter_part_gone', { field });
}
// One the person can see, locked. Others' personal filters do not exist for them.
async function load(db, projectId, filterId, user, canEdit) {
  const row = (await db.query('SELECT id, name, shared, fields, owner_id FROM saved_filters WHERE project_id = $1 AND id = $2 AND (shared OR owner_id = $3) FOR UPDATE', [projectId, filterId, user.id])).rows[0];
  if (!row) throw notFound('filter_not_found');
  if (row.owner_id !== user.id && !canEdit) throw forbidden({ permission: 'structure.edit' });
  return row;
}

// As the audit trail shows it: with the names of today where the trail cannot find them itself.
export async function shown(db, projectId, { name, fields: { assignee, label, archived, ...rest } }) {
  const live = await targets(db, projectId, [{ label }]);
  return { name, ...rest, ...(assignee && { [Number.isInteger(assignee) ? 'assignee_id' : 'assignee']: assignee }), ...(label && { label: live.label.get(label) ?? label }), ...(archived && { archived: true }) };
}

export async function createFilter(db, projectId, user, { name, fields, shared = false }) {
  await lock(db, projectId);
  await assertTargets(db, projectId, fields);
  await assertRoom(db, projectId, user.id, shared);
  return unique(() => db.query(`INSERT INTO saved_filters(project_id, owner_id, name, shared, fields) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, shared, fields`, [projectId, user.id, name, shared, JSON.stringify(fields)]));
}
// → { old, row }
export async function updateFilter(db, projectId, filterId, user, canEdit, change) {
  await lock(db, projectId);
  const old = await load(db, projectId, filterId, user, canEdit), next = { ...old, ...change };
  if (next.shared && !old.shared && !canEdit) throw forbidden({ permission: 'structure.edit' });
  if (change.fields) await assertTargets(db, projectId, change.fields);
  if (next.shared !== old.shared) await assertRoom(db, projectId, old.owner_id, next.shared);      // no longer shared: it goes back to its owner
  return { old, row: await unique(() => db.query('UPDATE saved_filters SET name = $3, shared = $4, fields = $5 WHERE project_id = $1 AND id = $2 RETURNING id, name, shared, fields', [projectId, filterId, next.name, next.shared, JSON.stringify(next.fields)])) };
}
export async function removeFilter(db, projectId, filterId, user, canEdit) {
  const row = await load(db, projectId, filterId, user, canEdit);
  await db.query('DELETE FROM saved_filters WHERE project_id = $1 AND id = $2', [projectId, filterId]);
  return row;
}

// use: a key of BUILTIN, the id of a filter the person can see, or null for none
export async function setDefault(db, projectId, user, page, use) {
  if (use === null) return db.query('DELETE FROM filter_defaults WHERE project_id = $1 AND user_id = $2 AND page = $3', [projectId, user.id, page]);
  const own = Number.isInteger(use);
  if (own) {
    const row = (await db.query('SELECT fields FROM saved_filters WHERE project_id = $1 AND id = $2 AND (shared OR owner_id = $3) FOR KEY SHARE', [projectId, use, user.id])).rows[0];
    if (!row) throw notFound('filter_not_found');
    if (page === 'board' && !onBoard(row.fields)) throw conflict('filter_list_only');
  }
  await db.query(`INSERT INTO filter_defaults(project_id, user_id, page, filter_id, builtin) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (project_id, user_id, page) DO UPDATE SET filter_id = EXCLUDED.filter_id, builtin = EXCLUDED.builtin`, [projectId, user.id, page, own ? use : null, own ? null : use]);
}
