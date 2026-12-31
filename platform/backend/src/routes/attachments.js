// /api/projects/:projectId — files of a task. Behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { query } from '../db/pool.js';
import { need, projectTx } from '../middleware/scope.js';
import { cleanName, deleteFile, finishFile, isImage, LIMITS, listFiles, putPart, readFile, readyFile, startFile } from '../services/attachments.js';
import { audit } from '../services/logs.js';
import { newsTx } from '../services/watch.js';
import { bad, idParam, parse, text } from '../utils/http.js';

const r = Router();
const fileName = (v, f) => text(LIMITS.name, { required: true })(typeof v === 'string' ? cleanName(v) : v, f);
const fileSize = (v, f) => {
  if (!Number.isInteger(v) || v < 0) throw bad('invalid_field', { field: f });
  if (!v) throw bad('file_empty');
  if (v > LIMITS.file) throw bad('file_too_large', { max: LIMITS.file / 1024 / 1024 });
  return v;
};
const base64 = v => { if (typeof v !== 'string' || !v) throw bad('invalid_part'); return v; };
const hash = (v, f) => { if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) throw bad('invalid_field', { field: f }); return v; };

const record = (db, req, action, { file, task }, key) => audit(db, req, { projectId: req.scope.projectId, action, entity: 'attachment', entityId: file.id, label: file.name,
  [key]: { size: file.size, task: `${task.title_ar} (${req.scope.project.code}-${task.number})` } });
const shown = ({ id, name, type, size, uploaded_by, created_at, ready_at }) => ({ id, name, type, size, uploaded_by, created_at, ready_at, image: isImage(type) });

r.get('/tasks/:id/attachments', need('task.view'), async (req, res) => res.json(await listFiles({ query }, req.scope.projectId, idParam(req.params.id), req.user.id)));

r.post('/tasks/:id/attachments', need('task.progress'), async (req, res) => {
  const taskId = idParam(req.params.id), b = parse(req.body, { name: fileName, size: fileSize }, { required: ['name', 'size'] });
  res.status(201).json(await projectTx(req, db => startFile(db, req.scope.projectId, taskId, req.user.id, b)));
});
r.put('/attachments/:fileId/parts/:n', need('task.progress'), async (req, res) => {
  const fileId = idParam(req.params.fileId), { data } = parse(req.body, { data: base64 }, { required: ['data'] });
  if (!/^\d{1,4}$/.test(req.params.n)) throw bad('invalid_part');
  await projectTx(req, db => putPart(db, req.scope.projectId, fileId, req.user.id, Number(req.params.n), data));
  res.json({ ok: true });
});
// sha256: what the browser read from the file, when it can compute one (it needs HTTPS for that)
r.post('/attachments/:fileId/finish', need('task.progress'), async (req, res) => {
  const fileId = idParam(req.params.fileId), sha256 = req.body && Object.keys(req.body).length ? parse(req.body, { sha256: hash }).sha256 : null;
  res.json(await newsTx(req, async (db, news) => {
    const done = await finishFile(db, req.scope.projectId, fileId, req.user.id, sha256);
    if (done.task) await news.changed([{ task: done.task.id, fields: ['files'] }]);
    if (done.task) await record(db, req, 'upload', done, 'after');
    return shown(done.file);
  }));
});

// RFC 5987; the plain name is for programs that do not know filename*.
const disposition = (kind, name) => `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`;

// ?inline=1: a picture for the page. Everything else is a download, whatever is asked. Never cached (app.js: no-store).
r.get('/attachments/:fileId', need('task.view'), async (req, res) => {
  const f = await readyFile({ query }, req.scope.projectId, idParam(req.params.fileId)), inline = req.query.inline === '1' && isImage(f.type);
  res.set({ 'Content-Type': inline || f.type === 'application/pdf' ? f.type : 'application/octet-stream', 'Content-Length': f.size, 'Content-Disposition': disposition(inline ? 'inline' : 'attachment', f.name),
    'Content-Security-Policy': "sandbox; default-src 'none'", 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'HEAD') return res.end();
  await pipeline(Readable.from(readFile({ query }, req.scope.projectId, f), { highWaterMark: 1 }), res)
    .catch(e => { if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw e; });               // the reader left
});

r.delete('/attachments/:fileId', need('task.progress'), async (req, res) => {
  const fileId = idParam(req.params.fileId);
  await projectTx(req, async db => {
    const gone = await deleteFile(db, req.scope.projectId, fileId, req.user.id, req.scope.can('structure.edit'));
    if (gone.file.ready_at) await record(db, req, 'remove', gone, 'before');               // an unfinished upload was never there for anyone
  });
  res.json({ ok: true });
});

export default r;
