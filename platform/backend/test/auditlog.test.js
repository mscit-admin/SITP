import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { messages } from '../../frontend/src/i18n/messages.js';
import { start } from './helper.js';

let t, server, base, admin, manager, p1, p2, csvCell, EXPORT;
// Rows with a chosen time: only possible with the triggers off, so the integrity test below comes last.
const plant = async (tbl, row) => {
  const c = await t.pool.connect();
  try {
    await c.query('SET session_replication_role = replica');
    const f = { prev_hash: '', row_hash: '', ...row }, k = Object.keys(f);
    await c.query(`INSERT INTO ${tbl}(seq, ${k.join(', ')}) SELECT last_seq + 1, ${k.map((_, i) => '$' + (i + 1)).join(', ')} FROM log_chain_head WHERE tbl = '${tbl}'`, Object.values(f));
    await c.query('UPDATE log_chain_head SET last_seq = last_seq + 1 WHERE tbl = $1', [tbl]);
  } finally { await c.query('RESET session_replication_role'); c.release(); }
};
const change = (label, ts, more = {}) => plant('audit_log', { ts, username: 'old', action: 'update', entity: 'task', label, ...more });
const list = async (q, path = '/audit') => { const r = await admin.get(path + q); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const labels = async q => (await list(q)).rows.map(r => r.label);
async function download(path, who = admin) {
  const res = await fetch(base + path, { headers: { cookie: who.cookie() } });
  const bytes = Buffer.from(await res.arrayBuffer());
  return { res, bytes, lines: bytes.toString('utf8').replace(/^\uFEFF/, '').split('\r\n').slice(0, -1) };
}

before(async () => {
  t = await start({ TIME_ZONE: 'Africa/Tripoli' });
  ({ csvCell, EXPORT } = await import('../src/services/auditlog.js'));
  server = (await import('../src/app.js')).createApp().listen(0, '127.0.0.1');       // the test client reads JSON only
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  await t.addUser('root', { admin: true });
  const mona = await t.addUser('mona');
  admin = await t.signIn('root');
  manager = await t.signIn('mona');
  p1 = (await admin.post('/projects', { code: 'ONE', name_ar: 'الأول', name_en: 'One', manager_ids: [mona] })).data;
  p2 = (await admin.post('/projects', { code: 'TWO', name_ar: 'الثاني', name_en: 'Two' })).data;
  await manager.post(`/projects/${p1.id}/groups`, { name_ar: 'Billing 100%', name_en: 'Billing' });
  await admin.post(`/projects/${p2.id}/groups`, { name_ar: 'المخزن', name_en: 'Store' });
});
after(async () => { server.closeAllConnections(); server.close(); await t.stop(); });

test('changes: each filter, alone and together', async () => {
  assert.ok((await list('?user=mona')).rows.every(r => r.username === 'mona'));
  assert.deepEqual(await labels('?user=mona'), ['Billing 100%']);
  assert.deepEqual(await labels(`?project=${p2.id}`), ['المخزن', 'الثاني']);
  assert.equal((await list(`?project=${p2.id}`)).rows[0].project_code, 'TWO');
  await admin.post('/users', { username: 'sami', full_name: 'Sami' });
  assert.deepEqual(await labels('?project=none'), ['sami']);
  assert.deepEqual(await labels('?entity=group'), ['المخزن', 'Billing 100%']);
  await admin.patch(`/projects/${p2.id}`, { name_en: 'Two b' });
  assert.deepEqual(await labels('?action=update'), ['الثاني']);
  assert.deepEqual(await labels('?q=BILLING'), ['Billing 100%']);
  assert.deepEqual(await labels('?q=' + encodeURIComponent('0%')), ['Billing 100%']);       // % is text, not a wildcard
  assert.deepEqual(await labels('?q=' + encodeURIComponent('مخز')), ['المخزن']);
  assert.deepEqual(await labels(`?action=create&entity=project&user=root&q=${encodeURIComponent('الأول')}&project=`), ['الأول']);
  assert.deepEqual(await labels('?user=nobody'), []);
});

test('invalid filters are a 400 that names the field; the logs cannot be changed here', async () => {
  for (const [q, field] of [['before=x', 'before'], ['from=2026-02-30', 'from'], ['to=1', 'to'], ['from=2026-02-02&to=2026-02-01', 'to'], ['project=0', 'project'], ['project=9999999999', 'project'],
    ['project=1&project=2', 'project'], ['action=a%27b', 'action'], ['entity=%00', 'entity'], ['q=%00', 'q'], ['user=a%00', 'user'], ['q=' + 'x'.repeat(201), 'q'], ['other=1', 'other'], ['event=login', 'event']]) {
    for (const path of ['/audit?', '/audit/export?']) {
      const r = await admin.get(path + q);
      assert.deepEqual([r.status, r.data.field], [400, field], path + q);
    }
  }
  for (const [q, field] of [['success=yes', 'success'], ['address=a%25', 'address'], ['event=A', 'event'], ['project=1', 'project'], ['success=1&success=0', 'success']]) {
    const r = await admin.get('/audit/sign-ins?' + q);
    assert.deepEqual([r.status, r.data.field], [400, field], q);
  }
  assert.equal((await admin.get('/audit/export?lang=fr')).status, 400);
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await admin.call(m, '/audit', {})).status, 404);
});

test('days begin and end at midnight in the time zone of the organisation', async () => {
  // Tripoli is UTC+2: 10 March lasts from 9 March 22:00Z to 10 March 22:00Z
  for (const ts of ['2025-03-09T21:59:59.999Z', '2025-03-09T22:00:00Z', '2025-03-10T21:59:59.999Z', '2025-03-10T22:00:00Z']) {
    await change(ts, ts);
    await plant('auth_log', { ts, username: 'old', event: 'login', success: true, ip: '10.1.2.3' });
  }
  const day = ['2025-03-10T21:59:59.999Z', '2025-03-09T22:00:00Z'];
  assert.deepEqual(await labels('?from=2025-03-10&to=2025-03-10'), day);
  assert.deepEqual((await list('?from=2025-03-10&to=2025-03-10', '/audit/sign-ins')).rows.map(r => r.ts), day.map(d => new Date(d).toISOString()));
  assert.deepEqual(await labels('?to=2025-03-09'), ['2025-03-09T21:59:59.999Z']);
  assert.equal((await labels('?from=2025-03-11&user=old'))[0], '2025-03-10T22:00:00Z');
});

test('pages work together with filters', async () => {
  for (let i = 0; i < 120; i++) await change('page ' + i, '2025-05-01T10:00:00Z', { action: i % 2 ? 'archive' : 'update', project_id: p1.id });
  const seen = [];
  for (let before = '', more = true; more;) {
    const d = await list(`?from=2025-05-01&to=2025-05-01&action=archive&before=${before}`);
    seen.push(...d.rows.map(r => r.label)); more = d.more; before = d.rows.at(-1).seq;
  }
  assert.deepEqual(seen, Array.from({ length: 60 }, (_, i) => 'page ' + (119 - 2 * i)));
});

test('sign-ins: event, result, user, dates and address; unknown names are not kept', async () => {
  const c = t.client();
  await c.post('/auth/login', { username: 'ghost', password: 'x' });
  await c.post('/auth/login', { username: 'mona', password: 'wrong' });
  await manager.get('/audit');
  const get = async q => (await list(q, '/audit/sign-ins')).rows;
  assert.deepEqual((await get('?event=login_unknown_user')).map(r => [r.username, r.success]), [[null, false]]);
  assert.deepEqual((await get('?event=any_failed_sign_in')).map(r => r.event), ['login_bad_password', 'login_unknown_user']);
  assert.deepEqual([...new Set((await get('?success=0')).map(r => r.success))], [false]);
  const mona = await get('?user=mona');
  assert.deepEqual(mona.map(r => r.event), ['access_denied', 'login_bad_password', 'login']);
  assert.equal(mona[0].detail.path, '/api/audit');
  await plant('auth_log', { ts: new Date(), username: 'net', event: 'login', success: true, ip: '10.1.2.30' });
  assert.equal((await get('?address=10.1.2.3')).length, 4);
  assert.equal((await get('?address=10.1.')).length, 5);
  assert.equal((await get('?address=10.1.2.30&user=net&success=1&event=login')).length, 1);
});

test('figures of the last 7 days, choices of the filters', async () => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Tripoli' }).format(new Date());
  const from = new Date(Date.parse(today) - 6 * 864e5).toISOString().slice(0, 10);
  await change('at the edge', new Date(Date.parse(from + 'T00:00:00+02:00')));
  await change('just before', new Date(Date.parse(from + 'T00:00:00+02:00') - 1));
  const s = (await admin.get('/audit/summary')).data, count = async (sql, p = []) => (await t.pool.query(`SELECT count(*)::int AS n FROM ${sql}`, p)).rows[0].n;
  assert.deepEqual(s, { from, changes: await count(`audit_log WHERE label = 'at the edge' OR ts > now() - interval '1 hour'`), sign_ins: 3, failed: 2, denied: await count(`auth_log WHERE event = 'access_denied'`) });
  assert.ok(s.changes >= 5 && s.denied >= 1);
  const o = (await admin.get('/audit/options')).data;
  assert.ok(o.actions.includes('archive') && o.entities.includes('group') && o.events.includes('login') && o.users.some(u => u.username === 'mona'));
  assert.deepEqual([o.time_zone, o.projects.map(p => p.code)], ['Africa/Tripoli', ['ONE', 'TWO']]);
});

test('CSV cells: quoted, and never a formula', () => {
  for (const v of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1', '  =1', '＝1']) assert.equal(csvCell(v), `"'${v}"`);
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(csvCell({ a: '=1' }), '"{""a"":""=1""}"');
  assert.deepEqual([csvCell(null), csvCell(false), csvCell(12)], ['""', '"false"', '"12"']);
});

test('CSV: the current filter, Arabic for Excel, local time; the export is itself recorded', async () => {
  await change('=HYPERLINK("http://x")', '2025-06-01T10:00:00Z', { old_value: { name_ar: 'أ' }, new_value: { name_ar: 'ب، "ج"' }, ip: '10.9.9.9', project_id: p1.id });
  const { res, bytes, lines } = await download(`/audit/export?lang=ar&from=2025-06-01&to=2025-06-01&project=${p1.id}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv; charset=utf-8/);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="audit-changes-\d{4}-\d\d-\d\d\.csv"/);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^"الرقم","الوقت \(Africa\/Tripoli\)","المستخدم"/);
  assert.match(lines[1], /^"\d+","2025-06-01 12:00:00","old","ONE","update","task","","'=HYPERLINK\(""http:\/\/x""\)","\{""name_ar"":""أ""\}","\{""name_ar"":""ب، \\""ج\\""""\}","10\.9\.9\.9"$/);
  const row = (await list('?action=export')).rows[0];
  assert.deepEqual([row.username, row.entity, row.new_value], ['root', 'audit_log', { from: '2025-06-01', to: '2025-06-01', project: 'ONE', rows: 1, total: 1 }]);
  const s = await download('/audit/sign-ins/export?lang=en&user=mona&event=login');
  assert.equal(s.lines[0], '"No.","Time (Africa/Tripoli)","User","Event","Success","Details","Address","Device"');
  assert.match(s.lines[1], /"mona","login","true"/);
  assert.equal(s.lines.length, 2);
  assert.equal((await list('?action=export')).rows[0].entity, 'auth_log');
});

test('CSV: read in parts without a gap; a file that is cut says so', async () => {
  const old = { ...EXPORT };
  Object.assign(EXPORT, { limit: 50, batch: 7 });
  try {
    const q = '?lang=en&from=2025-05-01&to=2025-05-01';
    const { res, lines } = await download('/audit/export' + q);
    assert.deepEqual([res.headers.get('x-export-rows'), res.headers.get('x-export-total')], ['50', '120']);
    assert.equal(lines.length, 52);
    assert.deepEqual(lines.slice(1, 51).map(l => /page \d+/.exec(l)[0]), Array.from({ length: 50 }, (_, i) => 'page ' + (119 - i)));
    assert.match(lines[51], /incomplete: it has the newest 50 of 120 rows/);
    EXPORT.limit = 120;
    assert.equal((await download('/audit/export' + q)).lines.length, 121);
  } finally { Object.assign(EXPORT, old); }
});

test('administrators only; the trail of one project is unchanged', async () => {
  for (const p of ['', '/sign-ins', '/export', '/sign-ins/export', '/options', '/summary', '/verify']) {
    assert.equal((await manager.get('/audit' + p)).status, 403, p);
    assert.equal((await t.client().get('/audit' + p)).status, 401, p);
  }
  const url = `/projects/${p1.id}/audit`, rows = (await manager.get(url)).data;
  assert.deepEqual([rows.rows.length, rows.more], [50, true]);
  assert.ok(rows.rows.every(r => r.project_id === p1.id && !('ip' in r)));
  // filters of the platform page mean nothing here: above all, no other project
  assert.deepEqual((await manager.get(`${url}?project=${p2.id}&user=root&before=x`)).data, rows);
  assert.equal((await manager.get(`${url}?before=${rows.rows.at(-1).seq}`)).data.rows[0].seq < rows.rows.at(-1).seq, true);
  assert.equal((await manager.get(`/projects/${p2.id}/audit`)).status, 404);
});

test('every event, action and type of item written by the server has a text in both languages', async () => {
  const texts = { ar: { ...messages.ar }, en: { ...messages.en } };
  for (const d of ['admin', 'task', 'talk']) {
    const dir = new URL(`../../frontend/src/i18n/${d}/`, import.meta.url);
    for (const f of fs.readdirSync(dir)) { const m = await import(new URL(f, dir)); Object.assign(texts.ar, m.ar); Object.assign(texts.en, m.en); }
  }
  const read = d => fs.readdirSync(new URL(d, import.meta.url)).map(f => fs.readFileSync(new URL(d + f, import.meta.url), 'utf8')).join('\n');
  const src = read('../src/routes/') + read('../src/services/') + read('../src/middleware/') + read('../scripts/');
  const events = new Set([...src.matchAll(/(?:logAuth\(req, \{[^;]*?event:([^;]*?), success|registerFailure\(req, u,([^;]*?)\);)/g)].flatMap(m => [...(m[1] ?? m[2]).matchAll(/'([a-z0-9_]+)'/g)].map(x => x[1])));
  for (const e of ['login', 'login_unknown_user', 'login_disabled_user', '2fa_bad_code', 'reauth_bad_password', 'access_denied']) assert.ok(events.has(e), 'the scan misses ' + e);
  const keys = [...events, 'any_failed_sign_in'].map(e => 'ev_' + e);
  for (const m of src.matchAll(/\baction: '([a-z0-9_]+)'/g)) keys.push('act_' + m[1]);
  for (const m of src.matchAll(/\bentity: '([a-z_]+)'/g)) keys.push('ent_' + m[1]);
  keys.push('ent_audit_log', 'ent_auth_log', 'act_archive', 'act_restore', 'act_note', 'act_create_admin', 'act_import');
  for (const l of ['ar', 'en']) assert.deepEqual([...new Set(keys)].filter(k => !texts[l][k]), [], l);
  const own = await import(new URL('audit.js', new URL("../../frontend/src/i18n/admin/", import.meta.url)));
  assert.deepEqual(Object.keys(own.ar).sort(), Object.keys(own.en).sort());
});

test('integrity: names the table and the rows that are changed or missing', async () => {
  const forced = async sql => {
    const c = await t.pool.connect();
    for (const s of ['SET session_replication_role = replica', ...sql, 'RESET session_replication_role']) await c.query(s);
    c.release();
    return (await admin.get('/audit/verify')).data;
  };
  // start again from an untouched chain (the planted rows above are outside it)
  let v = await forced(['DELETE FROM audit_log', 'DELETE FROM auth_log', `UPDATE log_chain_head SET last_seq = 0, last_hash = ''`]);
  for (let i = 0; i < 9; i++) await admin.patch(`/projects/${p2.id}`, { name_en: 'n' + i });
  v = (await admin.get('/audit/verify')).data;
  assert.deepEqual([v.ok, v.tables.map(x => [x.table, x.ok, x.rows, x.broken])], [true, [['audit_log', true, 9, 0], ['auth_log', true, 0, 0]]]);
  v = await forced([`UPDATE audit_log SET label = 'x' WHERE seq = 2`, 'DELETE FROM audit_log WHERE seq IN (4, 5, 9)']);
  assert.deepEqual([v.ok, v.tables[0].broken, v.tables[1].ok], [false, 3, true]);
  assert.deepEqual(v.tables[0].breaks, [{ seq: 2, kind: 'changed' }, { seq: 6, kind: 'missing_before', from: 4, to: 5 }, { seq: 8, kind: 'missing_at_end', from: 9, to: 9 }]);
});
