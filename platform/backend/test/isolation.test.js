// Two projects with their own people: nothing of one can be read, changed or referenced through the other.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, admin, A, B;
const people = {};

async function project(code) {
  const mgr = await t.addUser(code + '-mgr');
  const p = (await admin.post('/projects', { code, name_ar: 'مشروع ' + code, name_en: 'Project ' + code, manager_ids: [mgr] })).data;
  const c = await t.signIn(code + '-mgr'), url = `/projects/${p.id}`;
  for (const role of ['member', 'observer', 'client']) {
    const uid = await t.addUser(`${code}-${role}`);
    assert.equal((await c.post(url + '/members', { user_id: uid, role })).status, 201);
    people[`${code}-${role}`] = await t.signIn(`${code}-${role}`);
  }
  people[code + '-mgr'] = c;
  const group = (await c.post(url + '/groups', { name_ar: 'م', name_en: 'G ' + code })).data;
  const comp = (await c.post(url + '/components', { name_ar: 'ك', name_en: 'C ' + code, group_id: group.id })).data;
  const task = (await c.post(url + '/tasks', { title_ar: 'سر-' + code, title_en: 'secret-' + code, component_id: comp.id })).data;
  await c.post(`${url}/tasks/${task.id}/notes`, { text: 'note-' + code });
  const milestone = (await c.post(url + '/milestones', { name_ar: 'معلم-' + code, name_en: 'milestone-' + code, due_date: '2020-01-01' })).data;
  return { id: p.id, url, mgr, group, comp, task, milestone };
}

before(async () => {
  t = await start();
  await t.addUser('root', { admin: true });
  admin = await t.signIn('root');
  A = await project('a1');
  B = await project('b1');
});
after(() => t.stop());

test('a project of others answers exactly like one that does not exist, on every route', async () => {
  const c = people['b1-mgr'];
  const routes = [['GET', ''], ['PATCH', '', { name_en: 'x' }], ['POST', '/copy', { code: 'X1', name_ar: 'x', name_en: 'x' }], ['GET', '/audit'], ['GET', '/members'], ['GET', '/members/candidates?q=a1'],
    ['POST', '/members', { user_id: B.mgr, role: 'member' }], ['POST', '/members/invite', { full_name: 'x', email: 'x@org.ly', role: 'member' }], ['POST', `/members/${A.mgr}/invite`], ['PATCH', `/members/${A.mgr}`, { role: 'member' }], ['DELETE', `/members/${A.mgr}`],
    ['GET', '/tasks'], ['PATCH', `/tasks/${A.task.id}`, { percent: 5, version: 1 }], ['GET', `/tasks/${A.task.id}/notes`], ['POST', `/tasks/${A.task.id}/notes`, { text: 'x' }],
    ...[['groups', A.group], ['components', A.comp], ['tasks', A.task], ['milestones', A.milestone]].flatMap(([k, x]) => [['POST', '/' + k, {}],
      ['POST', `/${k}/${x.id}/archive`, {}], ['POST', `/${k}/${x.id}/restore`, {}]]),
    ['PATCH', `/groups/${A.group.id}`, { weight: 2 }], ['PATCH', `/components/${A.comp.id}`, { weight: 2 }],
    ['PATCH', `/milestones/${A.milestone.id}`, { name_en: 'x' }], ['GET', '/schedule'], ['GET', '/report'], ['GET', '/report.xlsx'], ['GET', '/plan'], ['GET', '/tasks/number/1'], ['POST', `/tasks/${A.task.id}/move`, { stage: 'doing', version: 1 }], ['POST', '/tasks/plan', { task_ids: [A.task.id], planned_due: '2030-01-01' }],
    ['POST', '/tasks/shift', { task_id: A.task.id, version: 1, planned_due: '2030-01-01', followers: true, stamp: 'x' }], ['POST', '/tasks/shift/undo', { tasks: [[A.task.id, 1, null, '2030-01-01']] }],
    ['GET', '/approvals'], ['GET', '/approvals/count'], ['POST', '/approvals/1/approve', { revision: 1 }], ['POST', '/approvals/1/reject', { revision: 1 }], ['POST', '/approvals/approve', { requests: [{ id: 1, revision: 1 }] }], ['DELETE', '/approvals/1'],
    ['GET', '/filters'], ['POST', '/filters', { name: 'x', fields: { priority: 'high' } }], ['PATCH', '/filters/1', { name: 'x' }], ['DELETE', '/filters/1'], ['PUT', '/filters/default', { page: 'list', use: 'overdue' }],
    ['GET', '/absences'], ['GET', '/working-days'], ['PUT', '/working-days', { weekend: [5] }], ['POST', '/working-days/days', { works: false, from: '2030-01-01', to: '2030-01-01', name_ar: 'x', name_en: 'x' }], ['DELETE', '/working-days/days/2030-01-01'], ['PUT', `/members/${A.mgr}/working-days`, { weekend: [5] }]];
  for (const [m, path, body] of routes) {
    const theirs = await c.call(m, A.url + path, body), none = await c.call(m, '/projects/999999' + path, body);
    assert.equal(theirs.status, 404, `${m} ${path}`);
    assert.deepEqual(theirs.data, { error: 'project_not_found' });
    assert.deepEqual(none.data, theirs.data);
  }
});

test('ids of another project do not exist inside one\'s own project', async () => {
  const c = people['b1-mgr'];
  for (const [m, path, body] of [
    ['PATCH', `/groups/${A.group.id}`, { weight: 2 }], ['PATCH', `/components/${A.comp.id}`, { weight: 2 }],
    ['PATCH', `/tasks/${A.task.id}`, { percent: 5, version: 1 }], ['POST', `/groups/${A.group.id}/archive`, {}],
    ['POST', `/components/${A.comp.id}/archive`, {}], ['POST', `/tasks/${A.task.id}/archive`, {}],
    ['GET', `/tasks/${A.task.id}/notes`], ['POST', `/tasks/${A.task.id}/notes`, { text: 'x' }],
    ['POST', '/components', { name_ar: 'x', name_en: 'x', group_id: A.group.id }], ['POST', '/tasks', { title_ar: 'x', title_en: 'x', component_id: A.comp.id }],
    ['PATCH', `/components/${B.comp.id}`, { group_id: A.group.id }], ['PATCH', `/tasks/${B.task.id}`, { component_id: A.comp.id, version: 1 }],
    ['PATCH', `/members/${A.mgr}`, { role: 'member' }], ['DELETE', `/members/${A.mgr}`],
    ['PATCH', `/milestones/${A.milestone.id}`, { name_en: 'x' }], ['POST', `/milestones/${A.milestone.id}/archive`, {}],
    ['PUT', `/members/${A.mgr}/working-days`, { weekend: [5] }],
    ['POST', '/tasks/plan', { task_ids: [B.task.id, A.task.id], planned_due: '2030-01-01' }], ['POST', `/tasks/${A.task.id}/move`, { stage: 'doing', version: 1 }],
    ['POST', '/tasks/shift', { task_id: A.task.id, version: 1, planned_due: '2030-01-01', followers: true, stamp: 'x' }], ['POST', '/tasks/shift/undo', { tasks: [[B.task.id, 1, null, '2030-01-01'], [A.task.id, 1, null, '2030-01-01']] }],
    ['PATCH', `/tasks/${B.task.id}`, { depends_on: [A.task.id], version: 1 }], ['POST', '/tasks', { title_ar: 'x', title_en: 'x', component_id: B.comp.id, depends_on: [A.task.id] }],
  ]) assert.equal((await c.call(m, B.url + path, body)).status, 404, `${m} ${path}`);
  assert.equal((await c.get(`${B.url}/tasks?component_id=${A.comp.id}`)).data.total, 0);
  // someone from outside cannot be assigned
  assert.equal((await c.patch(`${B.url}/tasks/${B.task.id}`, { assignee_id: A.mgr, version: 1 })).data.error, 'assignee_not_member');
  assert.equal((await c.get(`${B.url}/tasks`)).data.tasks[0].planned_due, null);
  // and nothing of A changed
  const a = (await people['a1-mgr'].get(A.url + '/tasks')).data.tasks;
  assert.deepEqual([a.length, a[0].percent, a[0].version, a[0].notes], [1, 0, 1, 1]);
});

test('the database itself refuses a child under another project\'s parent', async () => {
  await assert.rejects(t.pool.query(`INSERT INTO tasks(project_id, component_id, title_ar, title_en) VALUES ($1,$2,'x','x')`, [B.id, A.comp.id]), /foreign key/);
  await assert.rejects(t.pool.query('INSERT INTO task_dependencies VALUES ($1,$2,$3)', [B.id, B.task.id, A.task.id]), /foreign key/);
  const col = (await t.pool.query(`INSERT INTO board_columns(project_id, stage, name_ar, sort) VALUES ($1,'todo','secret-a1',9) RETURNING id`, [A.id])).rows[0].id;
  await assert.rejects(t.pool.query('UPDATE tasks SET board_column_id=$1 WHERE id=$2', [col, B.task.id]), /foreign key/);
  assert.equal((await admin.post(`${B.url}/tasks/${B.task.id}/move`, { column: col, version: 1 })).data.error, 'column_not_found');
  await t.pool.query('DELETE FROM board_columns WHERE id=$1', [col]);
  await assert.rejects(t.pool.query('UPDATE tasks SET assignee_id=$1 WHERE id=$2', [A.mgr, B.task.id]), /foreign key/);
  await assert.rejects(t.pool.query('UPDATE components SET group_id=$1 WHERE id=$2', [A.group.id, B.comp.id]), /foreign key/);
  await assert.rejects(t.pool.query(`INSERT INTO task_notes(project_id, task_id, text, by_id, by_name) VALUES ($1,$2,'x',$3,'x')`, [B.id, A.task.id, A.mgr]), /foreign key/);
});

test('lists, search and audit show only one\'s own project', async () => {
  for (const [who, c] of Object.entries(people)) {
    const code = who.slice(0, 2).toUpperCase(), other = code === 'A1' ? 'b1' : 'a1';
    const list = (await c.get('/projects')).data.projects;
    assert.deepEqual(list.map(p => p.code), [code], who);
    const own = code === 'A1' ? A : B;
    const found = JSON.stringify((await c.get('/search?q=' + other)).data);      // every text of a project has its code in it
    assert.ok(found.startsWith('{"results":') && !found.includes('"id"'), `${who} search`);
    for (const path of ['', '/tasks', '/tasks?q=secret', '/schedule', '/plan', '/audit', '/members']) {
      const r = await c.get(own.url + path);
      assert.ok(!JSON.stringify(r.data).toLowerCase().includes(`secret-${other}`) && !JSON.stringify(r.data).includes(`${other}-`), `${who} ${path}`);
    }
  }
  assert.equal((await admin.get('/projects')).data.projects.length, 2);
});

test('roles: member updates progress only, observer reads, client sees overall progress only', async () => {
  const url = A.url, task = `${url}/tasks/${A.task.id}`;
  const status = async (who, m, path, body) => (await people['a1-' + who].call(m, path, body)).status;
  const v = async () => (await people['a1-mgr'].get(url + '/tasks')).data.tasks[0].version;

  assert.equal(await status('member', 'PATCH', task, { percent: 60, version: await v() }), 403);       // not theirs yet
  assert.equal(await status('mgr', 'PATCH', task, { assignee_id: (await people['a1-member'].get('/auth/me')).data.user.id, version: await v() }), 200);
  assert.equal(await status('member', 'PATCH', task, { percent: 60, review_status: 'in_review', version: await v() }), 200);
  assert.equal(await status('member', 'PATCH', task, { title_en: 'x', version: await v() }), 403);
  assert.equal(await status('member', 'PATCH', task, { planned_due: '2030-01-01', version: await v() }), 403);
  assert.equal(await status('member', 'PATCH', task, { actual_start: '2020-01-01', version: await v() }), 403);
  assert.equal(await status('member', 'PATCH', task, { review_status: 'approved', version: await v() }), 403);
  assert.equal(await status('mgr', 'PATCH', task, { review_status: 'approved', version: await v() }), 200);
  assert.equal(await status('member', 'PATCH', task, { percent: 1, version: await v() }), 403, 'approved work is not reopened by lowering it');
  // only an approver takes an approval back
  assert.equal(await status('member', 'PATCH', task, { review_status: 'in_review', version: await v() }), 403);
  assert.equal(await status('member', 'PATCH', task, { depends_on: [], version: await v() }), 403);
  assert.equal(await status('observer', 'POST', task + '/move', { stage: 'doing', version: await v() }), 403);
  assert.equal(await status('member', 'POST', task + '/notes', { text: 'ok' }), 201);
  for (const who of ['member', 'observer', 'client']) {
    assert.equal(await status(who, 'POST', url + '/groups', { name_ar: 'x', name_en: 'x' }), 403);
    assert.equal(await status(who, 'POST', url + '/members', { user_id: B.mgr, role: 'member' }), 403);
    assert.equal(await status(who, 'PATCH', url, { name_en: 'x' }), 403);
    assert.equal(await status(who, 'PUT', url + '/board/columns', { columns: null, revision: 'x' }), 403);
    assert.equal(await status(who, 'GET', url + '/audit'), 403);
    assert.equal(await status(who, 'PUT', url + '/working-days', { weekend: [5] }), 403);
    assert.equal(await status(who, 'POST', url + '/milestones', { name_ar: 'x', name_en: 'x', due_date: '2030-01-01' }), 403);
    assert.equal(await status(who, 'POST', url + '/tasks/plan', { task_ids: [A.task.id], planned_due: '2030-01-01' }), 403);
    assert.equal(await status(who, 'POST', url + '/tasks/shift', { task_id: A.task.id, version: 1, planned_due: '2030-01-01', followers: true, stamp: 'x' }), 403);
    assert.equal(await status(who, 'POST', url + '/tasks/shift/undo', { tasks: [[A.task.id, 1, null, '2030-01-01']] }), 403);
    assert.equal((await people['a1-' + who].put('/calendar/weekend', { weekend: [] })).status, 403);
  }
  assert.equal(await status('observer', 'GET', url + '/tasks'), 200);
  assert.equal(await status('observer', 'PATCH', task, { percent: 1, version: await v() }), 403);
  assert.equal(await status('observer', 'POST', task + '/notes', { text: 'x' }), 403);
  for (const p of ['/tasks', '/members', '/schedule', '/plan', '/working-days', `/tasks/${A.task.id}/notes`]) assert.equal(await status('client', 'GET', url + p), 403);

  const seen = (await people['a1-client'].get(url)).data;
  assert.equal(seen.pct, 60);
  assert.deepEqual(Object.keys(seen).sort(), ['groups', 'pct', 'permissions', 'project', 'role']);
  assert.deepEqual(Object.keys(seen.groups[0]).sort(), ['id', 'name_ar', 'name_en', 'pct']);
  assert.ok(!('tasks' in (await people['a1-client'].get('/projects')).data.projects[0]));
});

test('several managers per project, several projects per manager; only administrators appoint managers', async () => {
  const mgr = people['a1-mgr'];
  assert.equal((await mgr.post(A.url + '/members', { user_id: B.mgr, role: 'manager' })).status, 403);
  assert.equal((await mgr.del(`${A.url}/members/${A.mgr}`)).status, 403);
  assert.equal((await admin.post(A.url + '/members', { user_id: B.mgr, role: 'manager' })).status, 201);
  assert.equal((await admin.post(A.url + '/members', { user_id: B.mgr, role: 'member' })).data.error, 'already_member');
  assert.equal((await people['b1-mgr'].get('/projects')).data.projects.length, 2);
  assert.equal((await people['b1-mgr'].get(A.url)).data.role, 'manager');
  // removal takes effect at once
  assert.equal((await admin.del(`${A.url}/members/${B.mgr}`)).status, 200);
  assert.equal((await people['b1-mgr'].get(A.url)).status, 404);
});

test('platform administration is closed to project managers', async () => {
  const c = people['a1-mgr'];
  for (const [m, p, b] of [['GET', '/users'], ['POST', '/users', { username: 'x1', full_name: 'x' }], ['POST', '/users/import/check', { users: [{ row: 2, username: 'x1', full_name: 'x' }] }], ['POST', `/users/import/projects/${A.id}`, { users: [{ row: 2, username: 'x1', full_name: 'x' }], batch: 'x'.repeat(24), role: 'member' }], ['POST', '/users/import/invite', { user_ids: [B.mgr] }], ['PATCH', `/users/${B.mgr}`, { is_system_admin: true }],
    ['POST', `/users/${B.mgr}/reset-password`, {}], ['GET', '/audit'], ['GET', '/audit/verify'], ['POST', '/projects', { code: 'ZZ', name_ar: 'x', name_en: 'x' }]]) {
    assert.equal((await c.call(m, p, b)).status, 403, m + p);
  }
});
