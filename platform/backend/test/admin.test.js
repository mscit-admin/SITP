import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { start } from './helper.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (...args) => promisify(execFile)(process.execPath, args, { cwd: root, env: process.env });
let t, admin, rootId;
before(async () => {
  t = await start();
  rootId = await t.addUser('root', { admin: true });
  admin = await t.signIn('root');
});
after(() => t.stop());

test('users: created with a one-time password that is never logged', async () => {
  const r = await admin.post('/users', { username: 'Mona', full_name: 'منى', email: 'mona@example.ly' });
  assert.equal(r.status, 201);
  const c = t.client();
  assert.equal((await c.post('/auth/login', { username: 'mona', password: r.data.temporary_password })).data.stage, 'done');
  assert.equal((await c.get('/projects')).data.error, 'password_change_required');
  assert.equal((await admin.post('/users', { username: 'mona', full_name: 'x' })).data.error, 'username_taken');
  assert.equal((await admin.post('/users', { username: 'mona2', full_name: 'x', email: 'MONA@example.ly' })).data.error, 'email_taken');
  assert.equal((await admin.post('/users', { username: 'a b', full_name: 'x' })).data.error, 'invalid_username');
  const logs = JSON.stringify([(await t.pool.query('SELECT * FROM audit_log')).rows, (await t.pool.query('SELECT * FROM auth_log')).rows, (await admin.get('/users')).data]);
  assert.ok(!logs.includes(r.data.temporary_password) && !logs.includes('password_hash'));
});

test('disabling, password reset and new administrator rights end the open sessions', async () => {
  const id = await t.addUser('fathi');
  for (const act of [() => admin.post(`/users/${id}/reset-password`), () => admin.post(`/users/${id}/reset-2fa`),
    () => admin.patch(`/users/${id}`, { is_system_admin: true }), () => admin.patch(`/users/${id}`, { is_active: false, is_system_admin: false })]) {
    const c = await t.signIn('fathi');
    assert.equal((await act()).status, 200);
    assert.equal((await c.get('/projects')).status, 401);
    await t.pool.query(`UPDATE users SET password_hash=(SELECT password_hash FROM users WHERE username='root') WHERE id=$1`, [id]);
  }
});

test('the last administrator stays, also when two are removed at the same moment', async () => {
  assert.equal((await admin.patch(`/users/${rootId}`, { is_active: false })).data.error, 'last_admin');
  const second = await t.addUser('root2', { admin: true });
  const other = await t.signIn('root2');
  const r = await Promise.all([admin.patch(`/users/${second}`, { is_system_admin: false }), other.patch(`/users/${rootId}`, { is_system_admin: false })]);
  assert.equal((await t.pool.query('SELECT count(*)::int AS n FROM users WHERE is_system_admin AND is_active')).rows[0].n, 1, JSON.stringify(r.map(x => x.data)));
  await t.pool.query('UPDATE users SET is_system_admin = (id = $1)', [rootId]);
  admin = await t.signIn('root');
});

test('a person is found by any of their data, and only their name, job and department are shown', async () => {
  const mk = async f => { const r = await admin.post('/users', f); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.user; };
  const u = await mk({ username: 'hsalem', full_name: 'هُدى أحمد سالم', email: 'huda.s@example.ly', employee_no: 'EMP-7741', phone: '+218 91-234 5678', job_title: 'محللة نظم', department: 'تقنية المعلومات' });
  await mk({ username: 'other1', full_name: 'Omar Naser', email: 'omar.n@example.ly', phone: '٠٩٢٥٥٥٠٠٠١' });
  assert.equal((await admin.get('/users')).data.users.find(x => x.username === 'other1').phone, '0925550001');
  assert.equal((await admin.post('/users', { username: 'dup1', full_name: 'x', employee_no: 'emp-7741' })).data.error, 'employee_no_taken');
  for (const phone of ['abc', '12', '+']) assert.equal((await admin.post('/users', { username: 'bad1', full_name: 'x', phone })).data.error, 'invalid_phone', phone);
  const p = (await admin.post('/projects', { code: 'SRCH', name_ar: 'x', name_en: 'x' })).data.id;
  const both = async q => {
    const [a, b] = [(await admin.get(`/projects/${p}/members/candidates?q=${encodeURIComponent(q)}`)).data.users, (await admin.get(`/chat-admin/people?q=${encodeURIComponent(q)}`)).data.people].map(l => l.filter(x => ['hsalem', 'other1'].includes(x.username)).map(x => x.username));
    assert.deepEqual(a, b, q);
    return a.join();
  };
  for (const q of ['هدي', 'هدى احمد', 'سالم هدى', 'HSAL', 'huda.s', 'huda.s@example.ly', 'emp-77', '7741', '٧٧٤١', '0912345678', '+218 91 2345678', '٢٣٤٥٦٧٨', 'محلله', 'تقنية المعلومات']) assert.equal(await both(q), 'hsalem', q);
  assert.equal(await both('omar'), 'other1');
  for (const q of ['example.ly', '567', 'هدى عمر', '%', '__', "' OR 1=1"]) assert.equal(await both(q), '', q);
  assert.deepEqual((await both('@example.ly')).split(',').sort(), ['hsalem', 'other1']);
  const shown = (await admin.get('/chat-admin/people?q=7741')).data.people[0];
  assert.deepEqual(shown, { id: u.id, username: 'hsalem', full_name: 'هُدى أحمد سالم', about: 'محللة نظم · تقنية المعلومات' });
  assert.equal((await admin.patch('/users/' + u.id, { phone: '', employee_no: null })).status, 200);
  assert.equal(await both('7741'), '');
});

test('commands: first administrator, catalogue import, audit check', async () => {
  const out = (await run('scripts/create-admin.js', 'boss', 'The Boss')).stdout;
  const password = /temporary password: (\S+)/.exec(out)[1];
  assert.equal((await t.client().post('/auth/login', { username: 'boss', password })).data.stage, 'done');
  await assert.rejects(run('scripts/create-admin.js', 'Bad Name', 'x'));
  // a chosen password: checked by the same rules, and not temporary
  const given = pw => { const p = run('scripts/create-admin.js', 'chief', 'The Chief', '--password-stdin'); p.child.stdin.end(pw + '\n'); return p; };
  await assert.rejects(given('short1'), e => e.code === 2);
  assert.ok(!(await given('Harbour-5521-x')).stdout.includes('Harbour'));
  const chief = t.client();
  assert.equal((await chief.post('/auth/login', { username: 'chief', password: 'Harbour-5521-x' })).data.stage, 'done');
  assert.equal((await chief.get('/projects')).status, 200);
  await run('scripts/import-catalog.js', '../../backend/src/db/seed/catalog.json', 'erp', 'منظومة', 'ERP');
  const p = (await admin.get('/projects')).data.projects.find(x => x.code === 'ERP');
  // 513 functions, 156 of them excluded in the previous system → archived here
  assert.equal(p.tasks, 357);
  assert.equal((await admin.get(`/projects/${p.id}/tasks?archived=1`)).data.total, 513);
  assert.equal(p.pct, 0);
  assert.match((await run('scripts/verify-audit.js')).stdout, /audit_log: intact/);
});

test('audit: before and after of each change, who, pages; no row for a change that changes nothing', async () => {
  const p = (await admin.post('/projects', { code: 'AU', name_ar: 'أ', name_en: 'A' })).data;
  await admin.patch(`/projects/${p.id}`, { name_en: 'B', name_ar: 'أ' });
  await admin.patch(`/projects/${p.id}`, { name_en: 'B' });
  const rows = (await admin.get(`/projects/${p.id}/audit`)).data.rows;
  assert.deepEqual(rows.map(r => [r.action, r.username, r.old_value, r.new_value])[0], ['update', 'root', { name_en: 'A' }, { name_en: 'B' }]);
  assert.equal(rows.length, 2);
  for (let i = 0; i < 55; i++) await admin.patch(`/projects/${p.id}`, { name_en: 'n' + i });
  const one = (await admin.get('/audit')).data, two = (await admin.get('/audit?before=' + one.rows.at(-1).seq)).data;
  assert.deepEqual([one.rows.length, one.more, two.rows[0].seq], [50, true, one.rows.at(-1).seq - 1]);
});

test('the log chains: concurrent writes stay linked; tampering is refused, and found when forced', async () => {
  const p = (await admin.post('/projects', { code: 'CH', name_ar: 'أ', name_en: 'A' })).data;
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => admin.post(`/projects/${p.id}/groups`, { name_ar: 'م' + i, name_en: 'G' + i })));
  assert.ok(rs.every(r => r.status === 201));
  assert.equal((await admin.get('/audit/verify')).data.ok, true);
  for (const sql of ['UPDATE audit_log SET username=$$x$$', 'DELETE FROM auth_log', 'TRUNCATE audit_log']) await assert.rejects(t.pool.query(sql), /append-only/);
  const forced = async sql => {
    const c = await t.pool.connect();
    await c.query('SET session_replication_role = replica');
    await c.query(sql);
    await c.query('RESET session_replication_role');
    c.release();
    return (await admin.get('/audit/verify')).data;
  };
  let v = await forced(`UPDATE audit_log SET username='someone' WHERE seq=3`);
  assert.deepEqual([v.ok, v.tables[0].breaks], [false, [{ seq: 3, kind: 'changed' }]]);
  v = await forced('DELETE FROM audit_log WHERE seq = (SELECT max(seq) FROM audit_log)');
  assert.equal(v.tables[0].breaks.at(-1).kind, 'missing_at_end');
});
