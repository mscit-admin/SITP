import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { query, tx } from '../db/pool.js';
import { bad, bool, id, oneOf, parse, requiredDate, stripBidi, text } from '../utils/http.js';
import { audit, logger } from './logs.js';

const PAGE = 50;
export const EXPORT = { limit: 50_000, batch: 5000 };         // rows in one file; rows read at a time
// What "a failed sign-in" counts; ANY_FAILED is one choice of the event filter.
const ANY_FAILED = 'any_failed_sign_in';
const FAILED = ['login_unknown_user', 'login_bad_password', 'login_while_paused', 'login_disabled_user', '2fa_bad_code'];

// ---- filters: query string → SQL ----
const invalid = field => bad('invalid_field', { field });
const pattern = re => (v, f) => { if (typeof v !== 'string' || !re.test(v)) throw invalid(f); return v; };
const plain = max => (v, f) => { const s = text(max)(v, f); if (s.includes('\0')) throw invalid(f); return stripBidi(s); };
const seq = (v, f) => Number(pattern(/^\d{1,15}$/)(v, f));
const name = pattern(/^[a-z0-9_]{1,60}$/);
const COMMON = { before: seq, user: plain(200), from: requiredDate, to: requiredDate };
const SPEC = {
  audit_log: { ...COMMON, project: (v, f) => (v === 'none' ? v : id(seq(v, f), f)), action: name, entity: name, q: plain(200) },
  auth_log: { ...COMMON, event: name, success: (v, f) => bool({ 1: true, 0: false }[v], f), address: pattern(/^[0-9a-f.:]{1,45}$/i) },
};

function readFilter(tbl, q) {
  const given = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== ''));
  const f = Object.keys(given).length ? parse(given, SPEC[tbl]) : {};
  if (f.from && f.to && f.from > f.to) throw invalid('to');
  return f;
}

// A day is a day of the organisation (config.timeZone), whatever the time zone of the database or the browser.
const dayStart = (day, zone, plus = 0) => `((${day}::date + ${plus})::timestamp AT TIME ZONE ${zone})`;

function where(f) {
  const params = [], p = v => `$${params.push(v)}`, c = [];
  if (f.before !== undefined) c.push(`l.seq < ${p(f.before)}`);
  if (f.user) c.push(`l.username = ${p(f.user)}`);
  if (f.from) c.push(`l.ts >= ${dayStart(p(f.from), p(config.timeZone))}`);
  if (f.to) c.push(`l.ts < ${dayStart(p(f.to), p(config.timeZone), 1)}`);
  if (f.project) c.push(f.project === 'none' ? 'l.project_id IS NULL' : `l.project_id = ${p(f.project)}`);
  if (f.action) c.push(`l.action = ${p(f.action)}`);
  if (f.entity) c.push(`l.entity = ${p(f.entity)}`);
  if (f.q) c.push(`strpos(lower(l.label), lower(${p(f.q)})) > 0`);
  if (f.event) c.push(f.event === ANY_FAILED ? `l.event = ANY(${p(FAILED)})` : `l.event = ${p(f.event)}`);
  if (f.success !== undefined) c.push(`l.success = ${p(f.success)}`);
  // "10.1." finds the network, "10.1.2.3" only that address
  if (f.address) c.push(/[.:]$/.test(f.address) ? `starts_with(l.ip, ${p(f.address.toLowerCase())})` : `l.ip = ${p(f.address.toLowerCase())}`);
  return { sql: c.length ? 'WHERE ' + c.join(' AND ') : '', params, p };
}

// ---- pages, newest first; `before` is the last seq of the previous page ----
async function select(tbl, f, limit, cols) {
  const w = where(f), from = tbl === 'audit_log' ? 'audit_log l LEFT JOIN projects p ON p.id = l.project_id' : 'auth_log l';
  return (await query(`SELECT ${cols} FROM ${from} ${w.sql} ORDER BY l.seq DESC LIMIT ${w.p(limit)}`, w.params)).rows;
}
const cut = rows => ({ rows: rows.slice(0, PAGE), more: rows.length > PAGE });

async function changes(f) {
  const page = cut(await select('audit_log', f, PAGE + 1, `l.seq, l.ts, l.project_id, p.code AS project_code, l.username, l.action, l.entity, l.entity_id,
      l.label, l.old_value, l.new_value`));
  return { ...page, names: { group_id: await names('groups', 'group_id', page.rows), component_id: await names('components', 'component_id', page.rows),
    assignee_id: await names('users', 'assignee_id', page.rows, 'full_name AS name_ar, full_name AS name_en'),
    manager_id: await names('users', 'manager_id', page.rows, 'full_name AS name_ar, full_name AS name_en') } };
}
// One project's own trail (audit.view): pages only, no filters.
export const auditPage = (q, projectId) => changes({ project: projectId, ...(/^\d{1,15}$/.test(q.before ?? '') ? { before: Number(q.before) } : {}) });
// Everything (system administrators, routes/audit.js).
export const changesPage = q => changes(readFilter('audit_log', q));
export const signInsPage = async q => cut(await select('auth_log', readFilter('auth_log', q), PAGE + 1, 'l.seq, l.ts, l.username, l.event, l.success, l.detail, l.ip, l.user_agent'));

// Names for the parent ids found in the rows, so the screen shows "Component: Sign-in" instead of a number.
async function names(table, field, rows, cols = 'name_ar, name_en') {
  const ids = [...new Set(rows.flatMap(r => [r.old_value?.[field], r.new_value?.[field]]).filter(Number.isInteger))];
  if (!ids.length) return {};
  return Object.fromEntries((await query(`SELECT id, ${cols} FROM ${table} WHERE id = ANY($1)`, [ids])).rows.map(r => [r.id, r]));
}

// Choices of the filters: what really occurs in the logs.
export async function filterOptions() {
  const list = async sql => (await query(sql)).rows.map(r => r.v);
  const [users, projects, actions, entities, events] = await Promise.all([
    query('SELECT username, full_name FROM users ORDER BY full_name, username').then(r => r.rows),
    query('SELECT id, code, name_ar, name_en FROM projects ORDER BY code').then(r => r.rows),
    list('SELECT DISTINCT action AS v FROM audit_log ORDER BY 1'), list('SELECT DISTINCT entity AS v FROM audit_log ORDER BY 1'),
    list('SELECT DISTINCT event AS v FROM auth_log ORDER BY 1')]);
  return { users, projects, actions, entities, events, time_zone: config.timeZone, export_limit: EXPORT.limit };
}

// Today and the six days before it.
export async function weekSummary() {
  const from = (await query('SELECT ((now() AT TIME ZONE $1)::date - 6) AS day', [config.timeZone])).rows[0].day;
  const since = `ts >= ${dayStart('$1', '$2')}`;
  const [a, b] = await Promise.all([query(`SELECT count(*)::int AS changes FROM audit_log WHERE ${since}`, [from, config.timeZone]),
    query(`SELECT count(*) FILTER (WHERE event = 'login')::int AS sign_ins, count(*) FILTER (WHERE event = ANY($3))::int AS failed,
      count(*) FILTER (WHERE event = 'access_denied')::int AS denied FROM auth_log WHERE ${since}`, [from, config.timeZone, FAILED])]);
  return { from, ...a.rows[0], ...b.rows[0] };
}

// ---- CSV ----
// A cell that a spreadsheet would run as a formula gets a leading apostrophe; every cell is quoted.
export const csvCell = v => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return `"${(/^(\s*[=+\-@＝＋－＠]|[\t\r\n])/.test(s) ? "'" + s : s).replaceAll('"', '""')}"`;
};
const line = cells => cells.map(csvCell).join(',') + '\r\n';
const CSV = {
  audit_log: {
    cols: 'l.seq, l.ts, l.username, p.code AS project_code, l.action, l.entity, l.entity_id, l.label, l.old_value, l.new_value, l.ip',
    ar: ['الرقم', 'الوقت', 'المستخدم', 'المشروع', 'الإجراء', 'نوع العنصر', 'رقم العنصر', 'العنصر', 'قبل', 'بعد', 'العنوان'],
    en: ['No.', 'Time', 'User', 'Project', 'Action', 'Type of item', 'Item no.', 'Item', 'Before', 'After', 'Address'],
  },
  auth_log: {
    cols: 'l.seq, l.ts, l.username, l.event, l.success, l.detail, l.ip, l.user_agent',
    ar: ['الرقم', 'الوقت', 'المستخدم', 'الحدث', 'نجح', 'التفاصيل', 'العنوان', 'الجهاز'],
    en: ['No.', 'Time', 'User', 'Event', 'Success', 'Details', 'Address', 'Device'],
  },
};
const CUT = {
  ar: (n, total) => `الملف غير كامل: فيه أحدث ${n} سجل من ${total}. ضيّق المدة لتصدير الباقي.`,
  en: (n, total) => `This file is incomplete: it has the newest ${n} of ${total} rows. Choose a shorter period to export the rest.`,
};

const FILE = { audit_log: 'changes', auth_log: 'sign-ins' };

// The rows of a filter as a file, read in parts by seq: rows written meanwhile are above `top` and stay out.
export async function exportCsv(req, res, tbl) {
  const { lang = 'ar', ...q } = req.query;
  oneOf(['ar', 'en'])(lang, 'lang');
  const f = readFilter(tbl, q), { cols, [lang]: head } = CSV[tbl];
  if (f.before !== undefined) throw invalid('before');                      // a page is not a filter
  const top = (await query('SELECT last_seq FROM log_chain_head WHERE tbl = $1', [tbl])).rows[0].last_seq + 1;
  const w = where({ ...f, before: top });
  const total = (await query(`SELECT count(*)::int AS n FROM ${tbl} l ${w.sql}`, w.params)).rows[0].n;
  const rows = Math.min(total, EXPORT.limit);
  const project = Number.isInteger(f.project) ? (await query('SELECT code FROM projects WHERE id = $1', [f.project])).rows[0]?.code ?? f.project : f.project;
  await tx(db => audit(db, req, { action: 'export', entity: tbl, after: { ...f, ...(project ? { project } : {}), rows, total } }));   // no file without its row

  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: config.timeZone, dateStyle: 'short', timeStyle: 'medium' });
  async function* lines() {
    yield '\uFEFF' + line(head.map((h, i) => (i === 1 ? `${h} (${config.timeZone})` : h)));     // the mark makes Excel read UTF-8
    for (let left = rows, last = top; left > 0;) {
      const part = await select(tbl, { ...f, before: last }, Math.min(left, EXPORT.batch), cols);
      if (!part.length) break;
      yield part.map(r => line(Object.values({ ...r, ts: clock.format(r.ts) }))).join('');
      left -= part.length; last = part.at(-1).seq;
    }
    if (total > rows) yield line([CUT[lang](rows, total)]);
  }
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'X-Export-Rows': rows, 'X-Export-Total': total,
    'Content-Disposition': `attachment; filename="audit-${FILE[tbl]}-${clock.format(new Date()).slice(0, 10)}.csv"` });
  // headers are gone by now: a failure ends the connection, so the browser sees an error and not a short file
  await pipeline(Readable.from(lines()), res).catch(e => {
    if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') logger.error({ err: e.message }, 'audit export failed');
    res.destroy();
  });
}
