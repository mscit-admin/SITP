import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, admin, url, g, c1, c2;
const mk = async (kind, body) => { const r = await admin.post(`${url}/${kind}`, body); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
const task = (component, extra = {}) => mk('tasks', { title_ar: 'مهمة', title_en: 'Task', component_id: component.id, ...extra });
const setTask = (x, body) => admin.patch(`${url}/tasks/${x.id}`, { version: x.version, ...body });

before(async () => {
  t = await start();
  await t.addUser('root', { admin: true });
  admin = await t.signIn('root');
  url = '/projects/' + (await admin.post('/projects', { code: 'p1', name_ar: 'أ', name_en: 'A', start_date: '2026-01-01', due_date: '2026-12-31' })).data.id;
  g = await mk('groups', { name_ar: 'م', name_en: 'G' });
  c1 = await mk('components', { name_ar: 'ك1', name_en: 'C1', group_id: g.id, weight: 3 });
  c2 = await mk('components', { name_ar: 'ك2', name_en: 'C2', group_id: g.id });
});
after(() => t.stop());

test('progress rolls up by weight; archived tasks stop counting', async () => {
  const a = await task(c1), b = await task(c1), c = await task(c2);
  assert.equal((await setTask(a, { percent: 100, test_status: 'passed' })).status, 200);
  assert.equal((await setTask(c, { percent: 20 })).status, 200);
  let p = (await admin.get(url)).data;
  assert.deepEqual([p.groups[0].components[0].pct, p.groups[0].components[1].pct, p.pct, p.tasks, p.done], [50, 20, 42.5, 3, 1]);
  assert.deepEqual(p.test_counts, { passed: 1, not_tested: 2 });
  await admin.post(`${url}/tasks/${b.id}/archive`);
  p = (await admin.get(url)).data;
  assert.deepEqual([p.pct, p.tasks], [80, 2]);
  assert.equal((await admin.get('/projects')).data.projects[0].pct, 80);
});

test('"passed" needs 100%, in one edit or two', async () => {
  const x = await task(c2);
  assert.equal((await setTask(x, { test_status: 'passed' })).data.error, 'passed_requires_100');
  const y = (await setTask(x, { percent: 100, test_status: 'passed' })).data;
  assert.equal((await setTask(y, { percent: 90 })).data.error, 'passed_requires_100');
  assert.equal((await setTask(y, { percent: 90, test_status: 'retest' })).status, 200);
});

test('a stale edit is refused; of two simultaneous edits one wins', async () => {
  const x = await task(c2);
  const r = await Promise.all([setTask(x, { percent: 10 }), setTask(x, { percent: 20 })]);
  assert.deepEqual(r.map(z => z.status).sort(), [200, 409]);
  assert.equal(r.find(z => z.status === 409).data.error, 'changed_meanwhile');
  assert.equal((await admin.patch(`${url}/tasks/${x.id}`, { percent: 5 })).data.field, 'version');
});

test('archiving: hides what is below, blocks changes there, and is undone top down', async () => {
  const gg = await mk('groups', { name_ar: 'م2', name_en: 'G2' });
  const cc = await mk('components', { name_ar: 'ك', name_en: 'C', group_id: gg.id });
  const x = await task(cc);
  const ids = async (q = '') => (await admin.get(`${url}/tasks?limit=200${q}`)).data.tasks.map(z => z.id);
  assert.ok((await ids()).includes(x.id));
  await admin.post(`${url}/components/${cc.id}/archive`);
  await admin.post(`${url}/groups/${gg.id}/archive`);
  assert.ok(!(await ids()).includes(x.id));
  assert.ok((await ids('&archived=1')).includes(x.id));
  assert.equal((await setTask(x, { percent: 5 })).data.error, 'parent_archived');
  assert.equal((await admin.post(`${url}/tasks/${x.id}/notes`, { text: 'x' })).data.error, 'parent_archived');
  assert.equal((await admin.post(`${url}/components`, { name_ar: 'x', name_en: 'x', group_id: gg.id })).data.error, 'parent_archived');
  assert.equal((await admin.post(`${url}/components/${cc.id}/restore`)).data.error, 'parent_archived');
  assert.equal((await admin.post(`${url}/groups/${gg.id}/archive`)).data.error, 'already_archived');
  assert.equal((await admin.post(`${url}/groups/${gg.id}/restore`)).status, 200);
  assert.equal((await admin.post(`${url}/components/${cc.id}/restore`)).status, 200);
  assert.ok((await ids()).includes(x.id));
  assert.equal((await admin.get(url)).data.groups.some(z => z.archived_at), false);
});

test('numbers: one after the other in each project, also when added at once; an archived task keeps its own', async () => {
  const xs = await Promise.all(Array.from({ length: 8 }, () => task(c2))), all = (await t.pool.query('SELECT number FROM tasks ORDER BY number')).rows.map(x => x.number);
  assert.deepEqual(all, all.map((_, i) => i + 1));
  await admin.post(`${url}/tasks/${xs[0].id}/archive`);
  assert.equal((await admin.get(`${url}/tasks/number/${xs[0].number}`)).data.task.id, xs[0].id);
  assert.equal((await admin.get(url + '/tasks/number/9999')).data.error, 'task_not_found');
});

test('notes: kept in order with their author, never changed or removed', async () => {
  const x = await task(c2);
  await admin.post(`${url}/tasks/${x.id}/notes`, { text: ' first \u202E' });
  await admin.post(`${url}/tasks/${x.id}/notes`, { text: 'second' });
  const n = (await admin.get(`${url}/tasks/${x.id}/notes`)).data.notes;
  assert.deepEqual(n.map(z => [z.text, z.by_name]), [['second', 'root name'], ['first', 'root name']]);
  await assert.rejects(t.pool.query(`UPDATE task_notes SET text='x' WHERE id=$1`, [n[0].id]), /append-only/);
  await assert.rejects(t.pool.query('DELETE FROM task_notes'), /append-only/);
});

test('input: unknown fields, wrong types, impossible dates and oversized text are refused', async () => {
  const e = async (path, body, m = 'post') => (await admin[m](path, body)).data.error;
  assert.equal(await e(url + '/groups', { name_ar: 'x', name_en: 'x', project_id: 5 }), 'unknown_field');
  assert.equal(await e(url + '/groups', { name_ar: ' ', name_en: 'x' }), 'field_required');
  assert.equal(await e(url + '/groups', { name_ar: 'x', name_en: 'x', weight: '1' }), 'invalid_field');
  assert.equal(await e(url + '/groups', { name_ar: 'x'.repeat(201), name_en: 'x' }), 'field_too_long');
  assert.equal(await e(url, { start_date: '2026-02-30' }, 'patch'), 'invalid_field');
  assert.equal(await e(url, { start_date: '2027-01-01' }, 'patch'), 'due_before_start');
  assert.equal(await e(url, {}, 'patch'), 'nothing_to_change');
  assert.equal(await e(url, { labels: { evil: 'x' } }, 'patch'), 'invalid_field');
  assert.equal(await e('/projects', { code: 'P1', name_ar: 'x', name_en: 'x' }), 'code_taken');
  assert.equal(await e('/projects', { code: 'P9', name_ar: 'x', name_en: 'x', manager_ids: [99999] }), 'user_not_found');
  assert.equal((await admin.get('/projects')).data.projects.length, 1, 'the failed project was rolled back');
  assert.equal((await admin.get(`${url}/tasks?q=${encodeURIComponent("%' OR 1=1 --")}`)).data.total, 0);
  assert.equal((await admin.get(`${url}/tasks?test_status=x`)).status, 400);
});

test('audit rows come with the names of the parents they mention', async () => {
  const a = (await admin.get(url + '/audit')).data;
  assert.equal(a.names.component_id[c2.id].name_en, 'C2');
});

test('level names, and an archived project is read-only until its status changes', async () => {
  assert.deepEqual((await admin.patch(url, { labels: { group_ar: 'الإدارات', group_en: ' ' } })).data.labels, { group_ar: 'الإدارات' });
  assert.equal((await admin.patch(url, { status: 'archived' })).status, 200);
  assert.equal((await admin.post(url + '/groups', { name_ar: 'x', name_en: 'x' })).data.error, 'project_archived');
  assert.equal((await admin.patch(url, { name_en: 'x' })).data.error, 'project_archived');
  assert.equal((await admin.patch(url, { status: 'active' })).status, 200);
  assert.equal((await admin.post(url + '/groups', { name_ar: 'x', name_en: 'x' })).status, 201);
});
