// /api/users/import: many accounts from a file, for system administrators. The page reads the file (frontend/src/lib/sheet.js)
// and sends the people in batches. Every rule of creating one account holds here (routes/users.js), and one more: a file
// never makes a system administrator, so the field is unknown here. Accounts that exist are never changed.
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { requireAdmin } from '../middleware/auth.js';
import { projectScope, projectTx } from '../middleware/scope.js';
import { temporaryPassword } from '../services/crypto.js';
import { audit } from '../services/logs.js';
import { mailSettings } from '../services/mailer.js';
import { sendLink } from '../services/passwordlinks.js';
import { hashPassword } from '../services/passwords.js';
import { HttpError, bad, bool, conflict, id, integer, parse } from '../utils/http.js';
import { enrol, mayHandle, role } from './members.js';
import { PUBLIC, SPEC, username } from './users.js';

const r = Router();
r.use(requireAdmin);

const MAX = 50;                   // people in one request
const MAX_EMAILS = 4;             // sent side by side, so one request waits for the slowest and not for all
const LOCK = 7150001;             // imports wait for each other: a repeated batch sees what the first attempt has done
const { is_system_admin: _never, ...COMMON } = SPEC;
// What a spreadsheet leaves of a long number (1.2E+09) is not the number.
const whole = check => (v, f) => {
  if (typeof v === 'string' && /^\s*[+-]?\d([.,]\d+)?E[+-]?\d+\s*$/i.test(v)) throw bad('number_shortened', { field: f });
  return check(v, f);
};
const FIELDS = { username, ...COMMON, employee_no: whole(SPEC.employee_no), phone: whole(SPEC.phone) };
const rowNo = integer(1, 1048576);

// → [{ row, user, problems: [{ field, code }] }]: every problem of every person, not only the first
function read(list, f) {
  if (!Array.isArray(list) || !list.length || list.length > MAX) throw bad('invalid_field', { field: f });
  const rows = list.map(x => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw bad('invalid_field', { field: f });
    const { row, ...given } = x, user = {}, problems = [];
    for (const [k, v] of Object.entries(given)) {
      if (!Object.hasOwn(FIELDS, k)) throw bad('unknown_field', { field: k.slice(0, 60) });
      try { user[k] = FIELDS[k](v, k); } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        problems.push({ ...e.extra, field: k, code: e.code });
      }
    }
    for (const k of ['username', 'full_name']) if (!Object.hasOwn(given, k)) problems.push({ field: k, code: 'field_required' });
    return { row: rowNo(row, 'row'), user, problems };
  });
  if (new Set(rows.map(x => x.row)).size !== rows.length) throw bad('invalid_field', { field: 'row' });
  for (const k of ['username', 'email', 'employee_no']) {
    const first = new Map();
    for (const x of rows) {
      const v = x.user[k]?.toLowerCase();
      if (!v) continue;
      if (first.has(v)) x.problems.push({ field: k, code: 'repeated_in_file', row: first.get(v) }); else first.set(v, x.row);
    }
  }
  return rows;
}

// Adds what other accounts already use.
async function withTaken(db, rows) {
  if (!rows.length) return rows;
  const taken = (await db.query(`SELECT EXISTS (SELECT 1 FROM users WHERE username = x.username) AS username,
      EXISTS (SELECT 1 FROM users WHERE email IS NOT NULL AND lower(email) = lower(x.email)) AS email,
      EXISTS (SELECT 1 FROM users WHERE employee_no IS NOT NULL AND lower(employee_no) = lower(x.employee_no)) AS employee_no
    FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY AS x(username, email, employee_no, i) ORDER BY i`,
  ['username', 'email', 'employee_no'].map(k => rows.map(x => x.user[k] ?? null)))).rows;
  return rows.map((x, i) => ({ ...x, problems: [...x.problems, ...Object.keys(taken[i]).filter(k => taken[i][k]).map(k => ({ field: k, code: k + '_taken' }))] }));
}

// A dry run: nothing is written.
r.post('/check', async (req, res) => {
  const { users } = parse(req.body, { users: read }, { required: ['users'] });
  res.json({ rows: await withTaken({ query }, users) });
});

// Accounts this batch made in an earlier attempt whose answer was lost → Map(username → account)
async function madeBefore(db, req, batch, rows) {
  // the audit log is long and is searched only when a name is taken at all
  const there = (await db.query(`SELECT ${PUBLIC} FROM users WHERE username = ANY($1)`, [rows.map(x => x.user.username)])).rows;
  if (!there.length) return new Map();
  const ids = new Set((await db.query(`SELECT entity_id FROM audit_log WHERE entity = 'user' AND action = 'create' AND entity_id = ANY($1) AND user_id = $2 AND new_value->>'import' = $3`,
    [there.map(u => u.id), req.user.id, batch])).rows.map(x => x.entity_id));
  const same = there.filter(u => ids.has(u.id));
  return new Map(same.map(u => [u.username, u]));
}

// One batch, one transaction. batch: a random name the page keeps when it repeats the request; it stands in the audit row of
// every account. invite: people with an address get a link afterwards (/invite) and no temporary password.
const batchName = (v, f) => { if (typeof v !== 'string' || !/^[\w-]{16,40}$/.test(v)) throw bad('invalid_field', { field: f }); return v; };
async function run(req, res) {
  const spec = { users: read, batch: batchName, invite: bool, ...(req.scope ? { role } : {}) };
  const { users, batch, invite, role: as } = parse(req.body, spec, { required: ['users', 'batch', ...(req.scope ? ['role'] : [])] });
  if (invite && !(await mailSettings()).enabled) throw conflict('email_off');
  if (req.scope) await mayHandle(req, null, as);

  // Hashing is slow on purpose, so it comes before the transaction, one after the other: other requests run in between.
  const fine = users.filter(x => !x.problems.length), secrets = new Map(), byLink = x => !!(invite && x.user.email);
  if (fine.some(byLink)) {
    const nobodyKnows = { hash: await hashPassword(temporaryPassword()) };
    for (const x of fine) if (byLink(x)) secrets.set(x.row, nobodyKnows);
  }
  for (const x of fine) if (!secrets.has(x.row)) { const password = temporaryPassword(); secrets.set(x.row, { password, hash: await hashPassword(password) }); }

  const change = async db => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    const before = await madeBefore(db, req, batch, fine), done = [];
    const checked = await withTaken(db, users.filter(x => !before.has(x.user.username) || x.problems.length));
    for (const x of checked.filter(y => !y.problems.length)) {
      const cols = [...Object.keys(x.user), 'password_hash'];
      const user = (await db.query(`INSERT INTO users(${cols.join(', ')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING ${PUBLIC}`,
        [...Object.values(x.user), secrets.get(x.row).hash])).rows[0];
      done.push({ x, user, fresh: true });
    }
    for (const x of fine) {
      const user = before.get(x.user.username), secret = secrets.get(x.row);
      if (!user) continue;
      // the password of the first attempt reached nobody: a new one, unless the account is in use by now
      const renew = secret.password && !user.last_login_at && user.must_change_password;
      if (renew) await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, secret.hash]);
      done.push({ x, user, renew });
    }
    for (const { x, user, fresh, renew } of done) {
      if (fresh) {
        await audit(db, req, { action: 'create', entity: 'user', entityId: user.id, label: user.username, after: { ...x.user, import: batch } });
        if (req.scope) await enrol(db, req, user.id, as);
      } else if (renew) await audit(db, req, { action: 'reset_password', entity: 'user', entityId: user.id, label: user.username });
    }
    return {
      created: done.map(({ x, user, fresh, renew }) => ({ row: x.row, user, ...((fresh || renew) && secrets.get(x.row).password ? { temporary_password: secrets.get(x.row).password } : {}) })).sort((a, b) => a.row - b.row),
      left_out: checked.filter(x => x.problems.length).map(x => ({ row: x.row, problems: x.problems })),
    };
  };
  for (let attempt = 1; ; attempt++) {
    // an account made by hand at the same moment took a name: look again, and leave that person out
    try { return res.status(201).json(await (req.scope ? projectTx(req, change) : tx(change))); } catch (e) {
      if (e.code !== '23505' || !/^users_/.test(e.constraint ?? '') || attempt === 3) throw e;
    }
  }
}
r.post('/', run);
r.post('/projects/:projectId', projectScope, run);

// Invitations to accounts nobody has signed in to yet. Not behind authLimiter: that one counts the sign-ins of a whole
// office behind one address, and 300 people invited from there would lock it out.
r.post('/invite', async (req, res) => {
  const { user_ids: ids } = parse(req.body, { user_ids: (v, f) => {
    if (!Array.isArray(v) || !v.length || v.length > MAX_EMAILS || new Set(v).size !== v.length) throw bad('invalid_field', { field: f });
    return v.map(x => id(x, f));
  } }, { required: ['user_ids'] });
  const s = await mailSettings();
  if (!s.enabled) throw conflict('email_off');
  const found = new Map((await query(`SELECT ${PUBLIC} FROM users WHERE id = ANY($1)`, [ids])).rows.map(u => [u.id, u]));
  const why = u => (!u ? 'user_not_found' : !u.is_active ? 'user_disabled' : !u.email ? 'user_without_email' : u.last_login_at ? 'already_signed_in' : null);
  const results = await Promise.all(ids.map(async userId => {
    const u = found.get(userId), no = why(u);
    if (no) return { user_id: userId, error: no };
    const e = await sendLink(u, s, { by: req.user.full_name });
    if (e) return { user_id: userId, error: e.code, server: e.scope === 'server' };           // server: nothing can be sent now
    await tx(db => audit(db, req, { action: 'send_link', entity: 'user', entityId: userId, label: u.username }));
    return { user_id: userId, error: null };
  }));
  res.json({ results });
});

export default r;
