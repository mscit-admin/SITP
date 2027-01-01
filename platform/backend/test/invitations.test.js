import assert from 'node:assert/strict';
import net from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { PASSWORD, start } from './helper.js';

// A mail server that accepts everything; `box` holds [address, readable text].
const box = [];
let refuse = false;
const smtp = net.createServer(s => {
  let b = '', data = null, to = '';
  s.on('error', () => {}); s.write('220 t\r\n');
  s.on('data', d => { b += d; for (let i; (i = b.indexOf('\r\n')) >= 0;) { const l = b.slice(0, i), w = l.slice(0, 4).toUpperCase(); b = b.slice(i + 2);
    if (data) { if (l === '.') { box.push([to, read(data.join('\r\n'))]); data = null; s.write('250 ok\r\n'); } else data.push(l); continue; }
    if (w === 'RCPT') to = /<(.*)>/.exec(l)[1];
    if (w === 'DATA') data = [];
    s.write(w === 'DATA' ? '354 go\r\n' : w === 'QUIT' ? '221 bye\r\n' : w === 'MAIL' && refuse ? '550 no\r\n' : '250 ok\r\n'); } });
});
const read = raw => { const part = /text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(raw), qp = /quoted-printable/i.test(part[0]);
  return Buffer.from(qp ? part[1].replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : part[1], qp ? 'latin1' : /base64/.test(part[0]) ? 'base64' : 'utf8').toString('utf8'); };

let t, admin, mgr, obs, A, B;
const person = async email => (await t.pool.query('SELECT id, username, language, is_system_admin, invited_by FROM users WHERE email = $1', [email])).rows[0];
const roles = async id => (await t.pool.query('SELECT p.code, m.role FROM project_members m JOIN projects p ON p.id = m.project_id WHERE m.user_id = $1 ORDER BY 1', [id])).rows.map(r => `${r.code}:${r.role}`);
before(async () => {
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  t = await start();
  await t.addUser('root', { admin: true }); const m = await t.addUser('mgr'); await t.addUser('obs');
  await t.pool.query(`UPDATE users SET email = username || '@org.ly'`);
  admin = await t.signIn('root');
  A = (await admin.post('/projects', { code: 'AAA', name_ar: 'أ', name_en: 'Alpha', manager_ids: [m] })).data; B = (await admin.post('/projects', { code: 'BBB', name_ar: 'ب', name_en: 'Beta' })).data;
  mgr = await t.signIn('mgr'); obs = await t.signIn('obs');
  assert.equal((await admin.patch('/email', { host: '127.0.0.1', port: smtp.address().port, security: 'none', from_address: 'p@org.ly', base_url: 'https://p.org.ly', enabled: true, current_password: PASSWORD })).status, 200);
});
beforeEach(() => { box.length = 0; refuse = false; });
after(async () => { await t.stop(); smtp.close(); });

test('to the platform with projects: one account, a role in each, one email that says so; the link opens it', async () => {
  const r = await admin.post('/users/invite', { full_name: 'هدى سالم', email: 'Huda.S@org.ly', language: 'en', projects: [{ project_id: B.id, role: 'observer' }, { project_id: A.id, role: 'member' }] });
  assert.deepEqual([r.status, r.data.link_error, r.data.user.username, 'temporary_password' in r.data], [201, null, 'huda.s', false]);
  const u = await person('Huda.S@org.ly');
  assert.deepEqual([await roles(u.id), u.language, u.is_system_admin], [['AAA:member', 'BBB:observer'], 'en', false]);
  assert.equal(box.length, 1);
  assert.match(box[0][1], /root name invited you to[\s\S]*huda\.s[\s\S]*Project: Alpha\. Your role: member\.[\s\S]*Project: Beta\. Your role: observer\./);
  const c = t.client(), token = /set-password#([\w-]{43})/.exec(box[0][1])[1];
  assert.equal((await c.post('/auth/link/password', { token, new_password: PASSWORD + 'x' })).status, 200);
  assert.equal((await c.post('/auth/login', { username: 'huda.s@org.ly', password: PASSWORD + 'x' })).data.stage, 'done');
  assert.deepEqual((await c.get('/projects')).data.projects.map(p => p.role).sort(), ['member', 'observer']);
  assert.equal((await c.get('/me/notifications')).data.rows.length, 0);                       // the invitation said it
  const acts = (await t.pool.query(`SELECT action, entity, project_id FROM audit_log ORDER BY seq DESC LIMIT 3`)).rows;
  assert.deepEqual(acts.map(a => `${a.action}:${a.entity}`), ['invite:user', 'create:member', 'create:member']);
});

test('usernames from addresses are free and valid; administrators only by invitation of one; what is refused', async () => {
  for (const [email, name] of [['huda.s@other.ly', 'huda.s2'], ['__x__@org.ly', 'user'], ['é+test@org.ly', 'test'], ['huda.s@third.ly', 'huda.s3']]) assert.equal((await admin.post('/users/invite', { full_name: 'X', email })).data.user?.username, name, email);
  assert.equal((await admin.post('/users/invite', { full_name: 'Boss', email: 'boss@org.ly', is_system_admin: true })).status, 201);
  assert.equal((await person('boss@org.ly')).is_system_admin, true);
  const refused = async (body, code) => assert.equal((await admin.post('/users/invite', { full_name: 'X', email: 'new@org.ly', ...body })).data.error, code, JSON.stringify(body));
  await refused({ email: 'a b@org.ly' }, 'invalid_email'); await refused({ email: '' }, 'field_required'); await refused({ projects: [{ project_id: 999, role: 'member' }] }, 'project_not_found');
  await refused({ projects: [{ project_id: A.id, role: 'owner' }] }, 'invalid_field'); await refused({ projects: [{ project_id: A.id, role: 'member' }, { project_id: A.id, role: 'client' }] }, 'invalid_field');
  await refused({ email: 'boss@org.ly' }, 'email_taken'); await refused({ username: 'x' }, 'unknown_field');
  assert.equal(await person('new@org.ly'), undefined);
  assert.equal((await mgr.post('/users/invite', { full_name: 'X', email: 'new@org.ly' })).status, 403);
  const two = await Promise.all(['same@a.ly', 'same@b.ly'].map(email => admin.post('/users/invite', { full_name: 'S', email })));
  assert.deepEqual(two.map(r => r.data.user.username).sort(), ['same', 'same2']);
});

test('an address with an account: added at once and told, nothing else of the account changes', async () => {
  const before = await person('obs@org.ly');
  const r = await admin.post('/users/invite', { full_name: 'Other Name', email: 'OBS@org.ly', projects: [{ project_id: A.id, role: 'observer' }] });
  assert.deepEqual([r.status, r.data.added, r.data.user.full_name, box.length], [201, true, 'obs name', 0]);
  assert.deepEqual(await person('obs@org.ly'), before);
  const [n] = (await obs.get('/me/notifications')).data.rows;
  assert.deepEqual([n.kind, n.actor, n.project_code, n.my_role, n.number], ['project_added', 'root name', 'AAA', 'observer', null]);
  assert.equal((await admin.post('/users/invite', { full_name: 'x', email: 'obs@org.ly', projects: [{ project_id: A.id, role: 'member' }] })).data.error, 'already_member');
  await admin.del(`/projects/${A.id}/members/${before.id}`);
  assert.equal((await obs.get('/me/notifications')).data.rows.length, 0);                     // no longer theirs to see
});

test('from a project: only with the permission, never above one\'s own rights, only into that project', async () => {
  const url = `/projects/${A.id}/members/invite`, who = (n, role = 'member') => ({ full_name: n, email: n + '@org.ly', role });
  assert.equal((await mgr.post(url, who('p1'))).status, 403);                                  // off until an administrator allows it
  assert.equal((await admin.patch('/permissions', { 'manager:members.invite': true })).status, 200);
  assert.equal((await mgr.post(url, who('p1', 'manager'))).status, 403);
  assert.equal((await mgr.post(url, { ...who('p1'), is_system_admin: true })).data.error, 'unknown_field');
  assert.equal((await mgr.post(url, who('p1', 'client'))).status, 201);
  const u = await person('p1@org.ly');
  assert.deepEqual([await roles(u.id), u.is_system_admin], [['AAA:client'], false]);
  assert.match(box[0][1], /Alpha|أ/);
  const list = (await mgr.get(`/projects/${A.id}/members`)).data;
  assert.equal(list.members.find(m => m.user_id === u.id).waiting, true);
  assert.ok(list.roles.client.length === 1 && list.roles.member.includes('task.view'));
  const seen = (await (await t.signIn('mgr')).get(`/projects/${A.id}/members`)).data; assert.ok(seen.roles);
  // again: to those who never signed in, and not at once
  const again = `/projects/${A.id}/members/${u.id}/invite`;
  assert.equal((await mgr.post(again)).data.error, 'invite_too_soon');
  await t.pool.query(`UPDATE users SET invited_at = now() - interval '6 minutes'`);
  assert.deepEqual((await mgr.post(again)).data, { link_error: null });
  await t.pool.query('UPDATE users SET last_login_at = now(), invited_at = NULL WHERE id = $1', [u.id]);
  assert.equal((await mgr.post(again)).data.error, 'already_signed_in');
  const other = (await admin.post('/users/invite', { full_name: 'o', email: 'o@org.ly', projects: [{ project_id: B.id, role: 'member' }] })).data.user.id;
  assert.equal((await mgr.post(`/projects/${A.id}/members/${other}/invite`)).data.error, 'member_not_found');
  // a limit for everyone but administrators
  await t.pool.query(`INSERT INTO users(username, full_name, password_hash, invited_by) SELECT 'bulk' || i, 'B', 'x', (SELECT id FROM users WHERE username = 'mgr') FROM generate_series(1, 30) i`);
  assert.deepEqual((await mgr.post(url, who('p2'))).data, { error: 'invite_limit', max: 30 });
  assert.equal((await admin.post(url, who('p2'))).status, 201);
});

test('email off or refused, disabled accounts, an archived project', async () => {
  const url = `/projects/${B.id}/members/invite`, body = n => ({ full_name: n, email: n + '@org.ly', role: 'member' });
  refuse = true;
  assert.equal((await admin.post(url, body('late'))).data.link_error, 'mail_refused');
  assert.ok(await person('late@org.ly'));                                                      // there, to be invited again
  await t.pool.query(`UPDATE users SET is_active = false WHERE email = 'late@org.ly'`);
  assert.equal((await admin.post(url, body('late'))).data.error, 'user_disabled');
  await admin.patch(`/projects/${B.id}`, { status: 'archived' });
  assert.equal((await admin.post(url, body('arch'))).data.error, 'project_archived');
  assert.equal((await admin.post('/users/invite', { full_name: 'x', email: 'arch@org.ly', projects: [{ project_id: B.id, role: 'member' }] })).data.error, 'project_not_found');
  await admin.patch(`/projects/${B.id}`, { status: 'active' });
  await admin.patch('/email', { enabled: false });
  assert.equal((await admin.post(url, body('arch'))).data.error, 'email_off');
  assert.equal(await person('arch@org.ly'), undefined);
});
