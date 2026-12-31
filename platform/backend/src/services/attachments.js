// Files of the tasks of ONE project, kept in the database in parts. A file is started with its name and size, its parts
// arrive in any order (repeating one is safe), and finishing checks the whole and makes it visible.
import crypto from 'node:crypto';
import { bad, conflict, forbidden, notFound } from '../utils/http.js';

const MB = 1024 * 1024;
// part: as base64 in JSON it fits the 100 kB of jsonBody and the 200 kB of nginx on existing servers
export const LIMITS = { file: 10 * MB, files: 20, project: 500 * MB, name: 200, part: 75_000 };
const LOCK = 7203021;
const BATCH = 4;                                        // parts read at a time

const one = async (db, sql, p) => (await db.query(sql, p)).rows[0];
export const partsOf = size => Math.ceil(size / LIMITS.part);

// The first bytes decide; what the browser says is not even read. Only the images are ever shown inside a page.
const SIGNATURES = [['image/png', /^\x89PNG\r\n\x1a\n/], ['image/jpeg', /^\xff\xd8\xff/], ['image/gif', /^GIF8[79]a/], ['image/webp', /^RIFF[^]{4}WEBP/],
  ['application/pdf', /^%PDF-/]];
export const typeOf = head => SIGNATURES.find(([, re]) => re.test(head.toString('latin1', 0, 16)))?.[0] ?? 'application/octet-stream';
export const isImage = type => type.startsWith('image/');

// "C:\x\a.pdf" → "a.pdf". Without control characters, line separators and halves of a character.
export const cleanName = s => {
  const n = s.toWellFormed().normalize('NFC').split(/[\\/]/).pop().replace(/[\p{Cc}\p{Zl}\p{Zp}\u061C]/gu, '').trim();
  return /^\.+$/.test(n) ? '' : n;
};

const taskOf = async (db, projectId, taskId, lock = '') => {
  const t = await one(db, `SELECT t.id, t.number, t.title_ar, t.archived_at, coalesce(c.archived_at, g.archived_at) AS parent_archived_at
    FROM tasks t JOIN components c ON c.project_id = t.project_id AND c.id = t.component_id
      JOIN groups g ON g.project_id = c.project_id AND g.id = c.group_id
    WHERE t.project_id = $1 AND t.id = $2 ${lock}`, [projectId, taskId]);
  if (!t) throw notFound('task_not_found');
  return t;
};
// Locked against archiving, of the task and of what is above it.
async function openTask(db, projectId, taskId) {
  const t = await taskOf(db, projectId, taskId, 'FOR SHARE OF t, c, g');
  if (t.archived_at) throw conflict('item_archived');
  if (t.parent_archived_at) throw conflict('parent_archived');
  return t;
}

// Uploads that are not finished count too: their space is promised.
const usage = (db, projectId, taskId) => one(db, `SELECT count(*) FILTER (WHERE task_id = $2) AS files, coalesce(sum(size), 0)::bigint AS size
  FROM attachments WHERE project_id = $1`, [projectId, taskId]);

export async function listFiles(db, projectId, taskId, userId) {
  await taskOf(db, projectId, taskId);
  const rows = (await db.query(`SELECT a.id, a.name, a.type, a.size, a.uploaded_by, u.full_name AS by_name, a.created_at, a.ready_at
    FROM attachments a JOIN users u ON u.id = a.uploaded_by
    WHERE a.project_id = $1 AND a.task_id = $2 AND (a.ready_at IS NOT NULL OR a.uploaded_by = $3) ORDER BY a.id DESC`, [projectId, taskId, userId])).rows;
  return { files: rows.filter(f => f.ready_at).map(f => ({ ...f, image: isImage(f.type) })),
    unfinished: rows.filter(f => !f.ready_at).map(({ id, name, size, created_at }) => ({ id, name, size, created_at })),       // the reader's own
    used: await usage(db, projectId, taskId), limits: LIMITS };
}

export async function startFile(db, projectId, taskId, userId, { name, size }) {
  await openTask(db, projectId, taskId);
  await db.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK, projectId]);              // starts in a project take turns, so the limits hold
  const used = await usage(db, projectId, taskId);
  if (used.files >= LIMITS.files) throw conflict('too_many_files', { max: LIMITS.files });
  if (used.size + size > LIMITS.project) throw conflict('project_files_full', { max: LIMITS.project / MB, left: Math.max(0, Math.floor((LIMITS.project - used.size) / MB * 10) / 10) });
  const { id } = await one(db, `INSERT INTO attachments(project_id, task_id, name, type, size, uploaded_by) VALUES ($1,$2,$3,'application/octet-stream',$4,$5) RETURNING id`,
    [projectId, taskId, name, size, userId]);
  return { id, parts: partsOf(size), part: LIMITS.part };
}

// An unfinished upload belongs to the person who started it. For others it is not there, as in the list.
const load = async (db, projectId, fileId, userId, lock) => {
  const f = await one(db, `SELECT * FROM attachments WHERE project_id = $1 AND id = $2 AND (ready_at IS NOT NULL OR uploaded_by = $3) ${lock}`, [projectId, fileId, userId]);
  if (!f) throw notFound('file_not_found');
  return f;
};

export async function putPart(db, projectId, fileId, userId, n, base64) {
  const f = await load(db, projectId, fileId, userId, 'FOR SHARE');                      // finishing waits for it; other parts do not
  if (f.uploaded_by !== userId) throw forbidden({ reason: 'not_uploader' });
  if (f.ready_at) throw conflict('upload_finished');
  const t = await taskOf(db, projectId, f.task_id);
  if (t.archived_at || t.parent_archived_at) throw conflict(t.archived_at ? 'item_archived' : 'parent_archived');
  const data = Buffer.from(base64, 'base64'), last = partsOf(f.size) - 1;
  if (n > last || data.length !== (n < last ? LIMITS.part : f.size - last * LIMITS.part) || data.toString('base64') !== base64) throw bad('invalid_part');
  await db.query(`INSERT INTO attachment_parts(project_id, attachment_id, n, data) VALUES ($1,$2,$3,$4)
    ON CONFLICT (project_id, attachment_id, n) DO UPDATE SET data = EXCLUDED.data`, [projectId, fileId, n, data]);
}

// The bytes in order, a few parts at a time.
export async function* readFile(db, projectId, f) {
  for (let n = 0; n < partsOf(f.size); n += BATCH) {
    const { rows } = await db.query('SELECT data FROM attachment_parts WHERE project_id = $1 AND attachment_id = $2 AND n >= $3 AND n < $4 ORDER BY n', [projectId, f.id, n, n + BATCH]);
    if (!rows.length) throw new Error(`file ${f.id}: parts are missing`);                  // deleted meanwhile
    for (const r of rows) yield r.data;
  }
}

// → { file, task }, or { file } when it was finished before: the answer to the first request may have been lost
export async function finishFile(db, projectId, fileId, userId, sha256) {
  const { task_id } = await load(db, projectId, fileId, userId, '');
  const task = await openTask(db, projectId, task_id);
  const f = await load(db, projectId, fileId, userId, 'FOR UPDATE');
  if (f.uploaded_by !== userId) throw forbidden({ reason: 'not_uploader' });
  if (f.ready_at) return { file: f };
  const got = await one(db, 'SELECT count(*) AS n, coalesce(sum(octet_length(data)), 0) AS size FROM attachment_parts WHERE project_id = $1 AND attachment_id = $2', [projectId, fileId]);
  if (got.n !== partsOf(f.size) || got.size !== f.size) throw conflict('upload_incomplete', { missing: partsOf(f.size) - got.n });
  const hash = crypto.createHash('sha256');
  let type;
  for await (const data of readFile(db, projectId, f)) { type ??= typeOf(data); hash.update(data); }
  const sum = hash.digest('hex');
  if (sha256 && sha256 !== sum) throw conflict('file_corrupt');
  return { task, file: await one(db, `UPDATE attachments SET type = $3, sha256 = $4, ready_at = now() WHERE project_id = $1 AND id = $2 RETURNING *`, [projectId, fileId, type, sum]) };
}

export async function readyFile(db, projectId, fileId) {
  const f = await one(db, 'SELECT * FROM attachments WHERE project_id = $1 AND id = $2 AND ready_at IS NOT NULL', [projectId, fileId]);
  if (!f) throw notFound('file_not_found');
  return f;
}

// The row and its parts are really deleted. any: also files of others.
export async function deleteFile(db, projectId, fileId, userId, any) {
  const { task_id } = await load(db, projectId, fileId, userId, '');
  const task = await openTask(db, projectId, task_id);
  const file = await load(db, projectId, fileId, userId, 'FOR UPDATE');
  if (file.uploaded_by !== userId && !any) throw forbidden({ reason: 'not_uploader' });
  await db.query('DELETE FROM attachments WHERE project_id = $1 AND id = $2', [projectId, fileId]);
  return { file, task };
}

// All projects: a job of the server, not of a person.
export const cleanUploads = async db => (await db.query(`DELETE FROM attachments WHERE ready_at IS NULL AND created_at < now() - interval '1 day'`)).rowCount;
