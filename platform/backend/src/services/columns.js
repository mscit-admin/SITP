// The board columns of ONE project. Each belongs to a stage (services/board.js), and every stage keeps at least one, so
// each task has a place. A task's column: where it was put, or the first one of its stage.
import { bad, conflict, notFound } from '../utils/http.js';
import { STAGES } from './board.js';
import { sha256 } from './crypto.js';

const STANDARD = [['todo', 'لم تبدأ', 'Not started'], ['doing', 'قيد التنفيذ', 'In progress'], ['review', 'للمراجعة', 'For review'], ['done', 'معتمدة', 'Approved']]
  .map(([stage, name_ar, name_en]) => ({ id: null, key: stage, stage, name_ar, name_en }));

// key: what the board uses to tell columns apart; the standard ones have no id
export async function columnsOf(db, projectId) {
  const rows = (await db.query('SELECT id, stage, name_ar, name_en FROM board_columns WHERE project_id = $1 ORDER BY sort, id', [projectId])).rows;
  return rows.length ? rows.map(c => ({ ...c, key: c.id })) : STANDARD;
}
export const revisionOf = columns => sha256(JSON.stringify(columns.map(c => [c.id, c.stage, c.name_ar, c.name_en]))).slice(0, 16);
export const columnOf = (columns, task, stage) =>
  columns.find(c => c.id !== null && c.id === task.board_column_id && c.stage === stage) ?? columns.find(c => c.stage === stage);

// Locked before the task, in the order a removal takes them, so the two never wait for each other.
export async function lockColumn(db, projectId, id) {
  const c = (await db.query('SELECT id, stage FROM board_columns WHERE project_id = $1 AND id = $2 FOR SHARE', [projectId, id])).rows[0];
  if (!c) throw notFound('column_not_found');
  return c;
}

const LOCK = 7203014;
const names = columns => columns.map(({ name_ar, name_en }) => ({ name_ar, name_en }));       // the screen shows the reader's language

// Replaces the whole set, in the order given: with an id it is renamed or moved, without one added; what is missing is
// removed. list = null: back to the standard columns. → { before, after } for the audit trail, or null.
export async function saveColumns(db, projectId, list, revision) {
  await db.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK, projectId]);
  const old = await columnsOf(db, projectId);
  if (revisionOf(old) !== revision) throw conflict('columns_changed');
  const by = new Map(old.filter(c => c.id).map(c => [c.id, c])), ids = (list ?? []).filter(c => c.id).map(c => c.id);
  if (new Set(ids).size !== ids.length) throw bad('invalid_field', { field: 'columns' });
  for (const c of list ?? []) {
    if (c.id && !by.has(c.id)) throw notFound('column_not_found');
    if (c.id && by.get(c.id).stage !== c.stage) throw bad('invalid_field', { field: 'stage' });
  }
  if (list && STAGES.some(s => !list.some(c => c.stage === s))) throw bad('column_stage_missing');
  const same = list ? JSON.stringify(list.map(c => [c.id ?? null, c.stage, c.name_ar, c.name_en])) === JSON.stringify(old.map(c => [c.id, c.stage, c.name_ar, c.name_en])) : !by.size;
  if (same) return null;
  await db.query('DELETE FROM board_columns WHERE project_id = $1 AND NOT (id = ANY($2))', [projectId, ids]);
  for (const [i, c] of (list ?? []).entries()) {
    if (c.id) await db.query('UPDATE board_columns SET name_ar = $3, name_en = $4, sort = $5 WHERE project_id = $1 AND id = $2', [projectId, c.id, c.name_ar, c.name_en, i]);
    else await db.query('INSERT INTO board_columns(project_id, stage, name_ar, name_en, sort) VALUES ($1,$2,$3,$4,$5)', [projectId, c.stage, c.name_ar, c.name_en, i]);
  }
  return { before: { columns: names(old) }, after: { columns: names(list ?? STANDARD) } };
}
