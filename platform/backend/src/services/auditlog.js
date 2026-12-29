import { query } from '../db/pool.js';

// One page of the audit trail, newest first; `before` is the last seq of the previous page.
// projectId: rows of that project only. Without it: everything (system administrators, routes/admin.js).
export async function auditPage(q, projectId = null) {
  const before = /^\d{1,15}$/.test(q.before ?? '') ? Number(q.before) : null;
  const rows = (await query(`SELECT a.seq, a.ts, a.project_id, p.code AS project_code, a.username, a.action, a.entity, a.entity_id,
      a.label, a.old_value, a.new_value FROM audit_log a LEFT JOIN projects p ON p.id = a.project_id
    WHERE ($1::int IS NULL OR a.project_id = $1) AND ($2::bigint IS NULL OR a.seq < $2) ORDER BY a.seq DESC LIMIT 51`,
  [projectId, before])).rows;
  const page = rows.slice(0, 50);
  return { rows: page, more: rows.length > 50, names: { group_id: await names('groups', 'group_id', page), component_id: await names('components', 'component_id', page),
    assignee_id: await names('users', 'assignee_id', page, 'full_name AS name_ar, full_name AS name_en') } };
}

// Names for the parent ids found in the rows, so the screen shows "Component: Sign-in" instead of a number.
async function names(table, field, rows, cols = 'name_ar, name_en') {
  const ids = [...new Set(rows.flatMap(r => [r.old_value?.[field], r.new_value?.[field]]).filter(Number.isInteger))];
  if (!ids.length) return {};
  return Object.fromEntries((await query(`SELECT id, ${cols} FROM ${table} WHERE id = ANY($1)`, [ids])).rows.map(r => [r.id, r]));
}
