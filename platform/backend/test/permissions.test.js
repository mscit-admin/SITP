// Permissions changed by an administrator, through real requests, and the project memberships on the user's page.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { ar, en } from '../../frontend/src/i18n/admin/users.js';
import { start } from './helper.js';

let t, admin, A, B, forgetSettings;
const id = {}, c = {};
const set = cells => admin.patch('/permissions', cells);
const grid = async (role, key) => (await admin.get('/permissions')).data.permissions.find(p => p.key === key).cells[role];
const audits = async () => (await admin.get('/audit')).data.rows;
const task = async () => (await c.mgr.get(A.url + '/tasks')).data.tasks.find(x => x.id === A.task.id);

async function project(code, managers) {
  const p = (await admin.post('/projects', { code, name_ar: code, name_en: code, manager_ids: managers })).data, url = `/projects/${p.id}`;
  const group = (await admin.post(url + '/groups', { name_ar: 'g', name_en: 'g' })).data;
  const comp = (await admin.post(url + '/components', { name_ar: 'c', name_en: 'c', group_id: group.id })).data;
  const made = (await admin.post(url + '/tasks', { title_ar: 't', title_en: 't', component_id: comp.id })).data;
  return { id: p.id, url, group, comp, task: made };
}
before(async () => {
  t = await start();
  ({ forgetSettings } = await import('../src/services/settings.js'));       // reads the configuration, so after start()
  id.root = await t.addUser('root', { admin: true });
  admin = await t.signIn('root');
  for (const u of ['mgr', 'member', 'member2', 'observer', 'client', 'outsider']) { id[u] = await t.addUser(u); c[u] = await t.signIn(u); }
  A = await project('AA', [id.mgr]);
  B = await project('BB', [id.outsider]);
  for (const u of ['member', 'member2', 'observer', 'client']) assert.equal((await c.mgr.post(A.url + '/members', { user_id: id[u], role: u.replace('2', '') })).status, 201);
});
beforeEach(async () => assert.equal((await admin.post('/permissions/restore-defaults')).status, 200));
after(() => t.stop());

test('defaults are what the roles could do before; only administrators read or change them', async () => {
  const perms = async who => (await c[who].get(A.url)).data.permissions.sort();
  assert.deepEqual(await perms('mgr'), ['audit.view', 'channels.manage', 'chat.post', 'chat.use', 'members.manage', 'project.manage', 'project.view', 'report.export', 'structure.edit', 'task.approve', 'task.progress', 'task.progress.any', 'task.view', 'time.set']);
  assert.deepEqual(await perms('member'), ['chat.post', 'chat.use', 'project.view', 'task.progress', 'task.view']);
  assert.deepEqual(await perms('observer'), ['chat.post', 'chat.use', 'project.view', 'report.export', 'task.view']);
  assert.deepEqual(await perms('client'), ['project.view']);
  assert.ok((await admin.get(A.url)).data.permissions.includes('managers.appoint'));
  for (const who of ['mgr', 'member', 'client']) {
    for (const r of [await c[who].get('/permissions'), await c[who].patch('/permissions', { 'member:audit.view': true }), await c[who].post('/permissions/restore-defaults')]) assert.equal(r.status, 403);
  }
  assert.equal((await t.client().get('/permissions')).status, 401);
});

test('granting and removing takes effect at the next request, on the same session', async () => {
  const milestone = () => c.member.post(A.url + '/milestones', { name_ar: 'm', name_en: 'm', due_date: '2030-01-01' });
  assert.equal((await milestone()).status, 403);
  assert.equal((await set({ 'member:time.set': true, 'observer:audit.view': true })).status, 200);
  assert.equal((await milestone()).status, 201);
  assert.equal((await c.observer.get(A.url + '/audit')).status, 200);
  assert.deepEqual(await grid('member', 'time.set'), { value: true, default: false, fixed: false });

  const progress = async who => (await c[who].patch(`${A.url}/tasks/${A.task.id}`, { percent: (await task()).percent + 1, version: (await task()).version })).status;
  assert.equal(await progress('member'), 403);
  await set({ 'member:task.progress.any': true });
  assert.equal(await progress('member'), 200);
  const approve = async who => (await c[who].post(`${A.url}/tasks/${A.task.id}/move`, { stage: 'done', version: (await task()).version })).status;
  assert.equal(await approve('member'), 403);
  await set({ 'manager:task.approve': false });
  assert.equal(await approve('mgr'), 403);

  assert.equal((await admin.post('/permissions/restore-defaults')).status, 200);
  assert.equal((await milestone()).status, 403);
  assert.equal((await c.observer.get(A.url + '/audit')).status, 403);
  assert.equal(await progress('member'), 403);
  // taken away from the managers as well: administrators keep everything
  await set({ 'manager:project.manage': false, 'member:task.progress': false });
  assert.equal((await c.mgr.patch(A.url, { name_en: 'x' })).status, 403);
  assert.equal((await c.member.post(`${A.url}/tasks/${A.task.id}/notes`, { text: 'x' })).status, 403);
  assert.equal((await admin.patch(A.url, { name_en: 'AA2' })).status, 200);
});

test('the limits are refused by the server, and nothing is stored', async () => {
  for (const cell of ['manager:project.view', 'member:task.view', 'client:task.view', 'client:audit.view', 'client:task.progress', 'observer:task.progress', 'observer:members.manage', 'manager:managers.appoint', 'member:managers.appoint']) {
    for (const v of [true, false]) assert.equal((await set({ [cell]: v })).data.error, 'permission_fixed', cell);
  }
  assert.equal((await set({ 'admin:task.view': false })).data.error, 'unknown_field');
  assert.equal((await set({ 'member:nothing': true })).data.error, 'unknown_field');
  assert.equal((await set({ 'member:audit.view': 'yes' })).data.error, 'invalid_field');
  assert.equal((await set({})).data.error, 'nothing_to_change');
  // what a permission needs: refused without it, also when it is the needed one that goes
  for (const x of [{ 'member:task.progress.any': true, 'member:task.progress': false }, { 'member:task.approve': true }, { 'member:structure.edit': true }, { 'manager:task.progress.any': false }]) {
    const r = await set(x);
    assert.deepEqual([r.status, r.data.error], [400, 'permission_needs'], JSON.stringify(x));
  }
  assert.ok((await admin.get('/permissions')).data.permissions.every(p => Object.values(p.cells).every(x => x.value === x.default)));
  // two administrators at the same moment never leave a half right behind
  await set({ 'member:task.progress.any': true });
  const both = await Promise.all([set({ 'member:task.approve': true }), set({ 'member:task.progress.any': false })]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 400]);
});

test('a value written past the page cannot go beyond the limits either', async () => {
  await t.pool.query(`UPDATE app_settings SET value = $1 WHERE key = 'permissions'`, [JSON.stringify({ 'client:task.view': true, 'client:audit.view': true, 'member:managers.appoint': true,
    'manager:managers.appoint': true, 'manager:task.view': false, 'member:task.approve': true, 'member:time.set': 'false', 'admin:project.view': false })]);
  forgetSettings();
  assert.deepEqual((await c.client.get(A.url)).data.permissions, ['project.view']);
  for (const p of ['/tasks', '/audit', '/members']) assert.equal((await c.client.get(A.url + p)).status, 403);
  assert.deepEqual((await c.member.get(A.url)).data.permissions, ['project.view', 'task.view', 'task.progress', 'chat.use', 'chat.post']);
  assert.equal((await c.mgr.get(A.url + '/tasks')).status, 200);
  assert.equal((await c.mgr.post(A.url + '/members', { user_id: id.outsider, role: 'manager' })).status, 403);
  await t.pool.query(`DELETE FROM app_settings WHERE key = 'permissions'`);
  forgetSettings();
});

test('members.manage gives nobody more than they have', async () => {
  await set({ 'member:members.manage': true, 'observer:audit.view': true });
  const m = (path, method, body) => c.member.call(method, A.url + '/members' + path, body);
  const refused = async (r, extra) => { r = await r; assert.deepEqual([r.status, r.data.error], [403, 'forbidden']); for (const [k, v] of Object.entries(extra)) assert.equal(r.data[k], v); };
  await refused(m('/' + id.member, 'PATCH', { role: 'manager' }), { permission: 'managers.appoint' });
  await refused(m('', 'POST', { user_id: id.outsider, role: 'manager' }), { permission: 'managers.appoint' });
  await refused(m('/' + id.mgr, 'DELETE'), { permission: 'managers.appoint' });
  await refused(m('/' + id.member, 'PATCH', { role: 'client' }), { reason: 'own_membership' });
  await refused(m('/' + id.member, 'DELETE'), { reason: 'own_membership' });
  // an observer may now see the audit, a member may not
  await refused(m('/' + id.member2, 'PATCH', { role: 'observer' }), { reason: 'role_above_own' });
  await refused(m('/' + id.observer, 'DELETE'), { reason: 'role_above_own' });
  await refused(m('', 'POST', { user_id: id.outsider, role: 'observer' }), { reason: 'role_above_own' });
  assert.equal((await m('/' + id.member2, 'PATCH', { role: 'client' })).status, 200);
  assert.equal((await c.mgr.patch(`${A.url}/members/${id.member2}`, { role: 'member' })).status, 200);
});

test('with every permission granted, projects stay apart and work still goes to managers and members only', async () => {
  const all = Object.fromEntries((await admin.get('/permissions')).data.permissions.flatMap(p => Object.entries(p.cells).filter(([, x]) => !x.fixed).map(([role]) => [`${role}:${p.key}`, true])));
  assert.equal((await set(all)).status, 200);
  for (const who of ['member', 'observer', 'client']) {
    for (const [m, path, body] of [['GET', ''], ['PATCH', '', { name_en: 'x' }], ['GET', '/tasks'], ['GET', '/audit'], ['GET', '/members'], ['POST', '/members', { user_id: id.member, role: 'member' }],
      ['PATCH', `/tasks/${B.task.id}`, { percent: 5, version: 1 }], ['POST', `/tasks/${B.task.id}/archive`, {}]]) {
      const r = await c[who].call(m, B.url + path, body);
      assert.deepEqual([r.status, r.data.error], [404, 'project_not_found'], `${who} ${m} ${path}`);
    }
  }
  assert.deepEqual((await c.member.get('/projects')).data.projects.map(p => p.code), ['AA']);
  for (const [m, path, body] of [['PATCH', `/tasks/${B.task.id}`, { percent: 5, version: 1 }], ['PATCH', `/groups/${B.group.id}`, { weight: 2 }], ['POST', '/tasks', { title_ar: 'x', title_en: 'x', component_id: B.comp.id }],
    ['PATCH', `/members/${id.outsider}`, { role: 'client' }], ['DELETE', `/members/${id.outsider}`]]) assert.equal((await c.member.call(m, A.url + path, body)).status, 404, path);
  assert.ok(!JSON.stringify((await c.member.get(A.url + '/audit')).data).includes('BB'));
  const assign = async who => (await c.member.patch(`${A.url}/tasks/${A.task.id}`, { assignee_id: id[who], version: (await task()).version })).data.error;
  for (const who of ['observer', 'client', 'outsider']) assert.equal(await assign(who), 'assignee_not_member');
  // the platform's administration does not depend on the matrix
  for (const p of ['/users', `/users/${id.member}`, '/audit', '/permissions']) assert.equal((await c.member.get(p)).status, 403);
});

test('audit: one row with only the changed cells, none for a change that changes nothing', async () => {
  const n = (await audits())[0].seq;
  await set({ 'member:audit.view': false });
  assert.equal((await audits())[0].seq, n);
  await set({ 'member:audit.view': true, 'member:time.set': false });
  const [r] = await audits();
  assert.deepEqual([r.seq, r.username, r.action, r.entity, r.label, r.old_value, r.new_value], [n + 1, 'root', 'update', 'settings', 'permissions', { 'member:audit.view': false }, { 'member:audit.view': true }]);
  await admin.post('/permissions/restore-defaults');
  assert.deepEqual((await audits())[0].new_value, { 'member:audit.view': false });
});

test('the user page: account, memberships and the projects left', async () => {
  const d = (await admin.get(`/users/${id.member}`)).data;
  assert.deepEqual([d.user.username, d.memberships.map(m => [m.code, m.role]), d.available.map(p => p.code)], ['member', [['AA', 'member']], ['BB']]);
  assert.ok(d.user.last_login_at && !JSON.stringify(d).includes('password_hash') && !JSON.stringify(d).includes('totp_secret'));
  assert.equal((await admin.get('/users/999999')).data.error, 'user_not_found');
});

test('memberships from the user page follow the rules of the members page', async () => {
  const url = `/users/${id.member}/projects/`;
  assert.equal((await admin.post(url + B.id, { role: 'manager' })).status, 201);
  assert.equal((await c.member.get(B.url)).data.role, 'manager');
  assert.equal((await admin.post(url + B.id, { role: 'member' })).data.error, 'already_member');
  assert.equal((await admin.post(url + 999999, { role: 'member' })).data.error, 'project_not_found');
  assert.equal((await admin.post(`/users/999999/projects/${B.id}`, { role: 'member' })).data.error, 'user_not_found');
  assert.equal((await admin.patch(url + B.id, { role: 'boss' })).data.error, 'invalid_field');
  assert.equal((await admin.patch(`/users/${id.client}/projects/${B.id}`, { role: 'member' })).data.error, 'member_not_found');

  const assign = async () => assert.equal((await admin.post(B.url + '/tasks/plan', { task_ids: [B.task.id], assignee_id: id.member })).data.changed, 1);
  const assignee = async () => (await admin.get(B.url + '/tasks')).data.tasks[0].assignee_id;
  await assign();
  assert.equal((await admin.get(`/users/${id.member}`)).data.memberships.find(m => m.id === B.id).assigned, 1);
  assert.equal((await admin.patch(url + B.id, { role: 'observer' })).status, 200);
  assert.equal(await assignee(), null);
  let [r] = await audits();
  assert.deepEqual([r.project_id, r.action, r.entity, r.label, r.old_value, r.new_value], [B.id, 'update', 'member', 'member', { role: 'manager' }, { role: 'observer', unassigned_tasks: 1 }]);
  await admin.patch(url + B.id, { role: 'member' });
  await assign();

  await admin.patch(B.url, { status: 'archived' });
  for (const x of [admin.patch(url + B.id, { role: 'client' }), admin.del(url + B.id), admin.post(`/users/${id.client}/projects/${B.id}`, { role: 'client' })]) assert.equal((await x).data.error, 'project_archived');
  assert.ok(!(await admin.get(`/users/${id.client}`)).data.available.some(p => p.id === B.id));
  await admin.patch(B.url, { status: 'active' });

  assert.equal((await admin.del(url + B.id)).status, 200);
  assert.equal(await assignee(), null);
  [r] = await audits();
  assert.deepEqual([r.project_id, r.action, r.old_value], [B.id, 'remove', { role: 'member', unassigned_tasks: 1 }]);
  assert.equal((await c.member.get(B.url)).status, 404);
  await admin.patch(`/users/${id.client}`, { is_active: false });
  assert.equal((await admin.post(`/users/${id.client}/projects/${B.id}`, { role: 'client' })).data.error, 'user_not_found');

  // a project manager has no way in, not even for their own project
  for (const [m, p, b] of [['GET', `/users/${id.member}`], ['POST', `/users/${id.member}/projects/${B.id}`, { role: 'member' }], ['PATCH', `/users/${id.member}/projects/${A.id}`, { role: 'client' }], ['DELETE', `/users/${id.member}/projects/${A.id}`]]) {
    assert.equal((await c.mgr.call(m, p, b)).status, 403, m + p);
  }
});

test('texts: the same keys in both languages, and a name for every cell the audit can show', async () => {
  assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort());
  for (const p of (await admin.get('/permissions')).data.permissions) for (const role of Object.keys(p.cells)) assert.ok(en['perm_' + p.key] && en[`field_${role}:${p.key}`]);
  for (const e of ['permission_fixed', 'permission_needs', 'own_membership', 'role_above_own']) assert.ok(en['err_' + e]);
});
