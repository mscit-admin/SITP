// Number, priority, type and labels of tasks.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, admin, mgr, ali, aliId, obs, client, url, other, comp, pid;
before(async () => {
  t = await start();
  await t.addUser('root', { admin: true });
  const mgrId = await t.addUser('mgr'), obsId = await t.addUser('obs'), clientId = await t.addUser('client'); aliId = await t.addUser('ali');
  admin = await t.signIn('root'); mgr = await t.signIn('mgr'); ali = await t.signIn('ali'); obs = await t.signIn('obs'); client = await t.signIn('client');
  pid = (await admin.post('/projects', { code: 'erp-1', name_ar: 'أ', name_en: 'A', manager_ids: [mgrId] })).data.id; url = '/projects/' + pid;
  for (const [user_id, role] of [[aliId, 'member'], [obsId, 'observer'], [clientId, 'client']]) await mgr.post(url + '/members', { user_id, role });
  const parts = async u => {
    const g = (await admin.post(u + '/groups', { name_ar: 'م', name_en: 'G' })).data;
    return (await admin.post(u + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id })).data;
  };
  comp = await parts(url);
  other = { url: '/projects/' + (await admin.post('/projects', { code: 'b1', name_ar: 'ب', name_en: 'B' })).data.id };
  other.comp = await parts(other.url);
  other.task = (await admin.post(other.url + '/tasks', { title_ar: 'م', title_en: 'T', component_id: other.comp.id })).data;
  other.label = (await admin.post(other.url + '/labels', { name: 'theirs' })).data;
});
after(() => t.stop());
const ok = r => { assert.ok(r.status < 300, JSON.stringify(r)); return r.data; };
const mk = async (extra = {}) => ok(await mgr.post(url + '/tasks', { title_ar: 'مهمة', title_en: 'Task', component_id: comp.id, ...extra }));
const label = async (name, color) => ok(await mgr.post(url + '/labels', { name, ...(color ? { color } : {}) }));
const patch = (c, x, body) => c.patch(`${url}/tasks/${x.id}`, { version: x.version, ...body });
const get = async x => ok(await mgr.get(`${url}/tasks/number/${x.number}`)).task;
const list = async q => ok(await mgr.get(`${url}/tasks?${q}`)).tasks.map(z => z.id);
const lastAudit = async () => (await mgr.get(url + '/audit')).data.rows[0];
const names = x => x.labels.map(l => l.name);

test('priority and type: standard values, only known ones, changed like the title and audited', async () => {
  const x = await mk({ assignee_id: aliId }), y = await mk({ priority: 'urgent', type: 'bug' });
  assert.deepEqual([x.priority, x.type, y.priority, y.type], ['normal', 'task', 'urgent', 'bug']);
  assert.equal((await patch(mgr, x, { priority: 'p1' })).data.field, 'priority');
  assert.equal((await patch(mgr, x, { type: null })).data.field, 'type');
  for (const body of [{ priority: 'high' }, { type: 'bug' }, { labels: [] }]) assert.equal((await patch(ali, x, body)).data.permission, 'structure.edit');
  assert.equal(ok(await patch(mgr, x, { priority: 'high', type: 'feature' })).version, x.version + 1);
  const a = await lastAudit();
  assert.deepEqual([a.old_value, a.new_value], [{ priority: 'normal', type: 'task' }, { priority: 'high', type: 'feature' }]);
});

test('labels: who may read and change them, names differ, the audit trail has names', async () => {
  const l = await label(' واجهة ', 'blue');
  assert.deepEqual([l.name, l.color], ['واجهة', 'blue']);
  assert.deepEqual((await lastAudit()).new_value, { name: 'واجهة', label_color: 'blue' });
  assert.equal((await label('Api')).color, 'gray');
  for (const [body, error] of [[{ name: 'API' }, 'label_taken'], [{ name: ' ' }, 'field_required'], [{ name: 'x'.repeat(41) }, 'field_too_long'], [{ name: 'x', color: '#fff' }, 'invalid_field'], [{ color: 'red' }, 'field_required']])
    assert.equal((await mgr.post(url + '/labels', body)).data.error, error);
  for (const c of [ali, obs]) {
    assert.equal(ok(await c.get(url + '/labels')).labels.length, 2);
    assert.equal((await c.post(url + '/labels', { name: 'x' })).status, 403);
    assert.equal((await c.patch(`${url}/labels/${l.id}`, { name: 'x' })).status, 403);
    assert.equal((await c.del(`${url}/labels/${l.id}`)).status, 403);
  }
  assert.equal((await client.get(url + '/labels')).status, 403);
  ok(await mgr.patch(`${url}/labels/${l.id}`, { name: 'شاشات', color: 'blue' }));
  assert.deepEqual((await lastAudit()).new_value, { name: 'شاشات' });
  assert.equal((await mgr.patch(`${url}/labels/${l.id}`, { name: 'aPI' })).data.error, 'label_taken');
  const seq = (await lastAudit()).seq;
  ok(await mgr.patch(`${url}/labels/${l.id}`, { color: 'blue' }));
  assert.equal((await lastAudit()).seq, seq);
});

test('labels of a task: with the other fields and the same version, or not at all', async () => {
  const a = await label('a1'), b = await label('b2', 'red');
  let x = await mk({ labels: [b.id, a.id, a.id] });
  assert.deepEqual((await lastAudit()).new_value.task_labels, ['a1', 'b2']);
  assert.deepEqual((await get(x)).labels, [{ id: a.id, name: 'a1', color: 'gray' }, { id: b.id, name: 'b2', color: 'red' }]);
  // labels alone also make a new version, so an edit based on the old ones is refused
  const v = ok(await patch(mgr, x, { labels: [b.id] })).version;
  assert.equal(v, x.version + 1);
  assert.deepEqual([(await lastAudit()).old_value, (await lastAudit()).new_value], [{ task_labels: ['a1', 'b2'] }, { task_labels: ['b2'] }]);
  assert.equal((await patch(mgr, x, { labels: [a.id] })).data.error, 'changed_meanwhile');
  x = await get(x);
  const seq = (await lastAudit()).seq;
  assert.equal(ok(await patch(mgr, x, { labels: [b.id] })).version, v);
  assert.equal((await lastAudit()).seq, seq);
  // the title is not saved when a label is not there
  assert.equal((await patch(mgr, x, { title_en: 'no', labels: [999999] })).data.error, 'label_not_found');
  assert.equal((await get(x)).title_en, 'Task');
  // two at the same time: one wins
  const r = await Promise.all([patch(mgr, x, { labels: [a.id] }), patch(mgr, x, { labels: [a.id, b.id] })]);
  assert.deepEqual(r.map(z => z.status).sort(), [200, 409]);
  // more than 20
  const many = []; for (let i = 0; i < 21; i++) many.push((await label('n' + i)).id);
  x = await get(x);
  assert.deepEqual((await patch(mgr, x, { labels: many })).data, { error: 'too_many_labels', max: 20 });
  x = { ...x, version: ok(await patch(mgr, x, { labels: many.slice(1) })).version };
  assert.equal((await mgr.post(url + '/tasks/plan', { task_ids: [x.id], add_label: many[0] })).data.error, 'too_many_labels');
  assert.equal((await get(x)).labels.length, 20);
});

test('removing a label takes it off its tasks and counts them; also while tasks are being given it', async () => {
  const l = await label('gone'), keep = await label('keep'), x = await mk({ labels: [l.id, keep.id] }), y = await mk({ labels: [l.id] });
  await mgr.post(`${url}/tasks/${y.id}/archive`);
  assert.equal(ok(await mgr.get(url + '/labels')).labels.find(z => z.id === l.id).tasks, 2);
  assert.equal(ok(await mgr.del(`${url}/labels/${l.id}`)).tasks, 2);
  const a = await lastAudit();
  assert.deepEqual([a.action, a.entity, a.label, a.new_value], ['remove', 'label', 'gone', { unlabelled_tasks: 2 }]);
  assert.deepEqual(names(await get(x)), ['keep']);
  assert.equal((await mgr.del(`${url}/labels/${l.id}`)).data.error, 'label_not_found');
  for (let i = 0; i < 10; i++) {
    const m = await label('m' + i), z = await mk(), w = await mk({ labels: [m.id] });
    const r = await Promise.all([patch(mgr, z, { labels: [m.id] }), patch(mgr, w, { labels: [keep.id] }), mgr.del(`${url}/labels/${m.id}`)]);
    assert.ok([200, 404].includes(r[0].status)); assert.deepEqual([r[1].status, r[2].status], [200, 200]);
    assert.deepEqual([names(await get(z)), names(await get(w))], [[], ['keep']]);
  }
  // the same name twice at once
  assert.deepEqual((await Promise.all([1, 2].map(() => mgr.post(url + '/labels', { name: 'twin' })))).map(z => z.status).sort(), [201, 409]);
});

test('many at once: priority, type and one more label; all or nothing', async () => {
  const l = await label('bulk'), own = await label('own'), a = await mk({ labels: [own.id] }), b = await mk({ labels: [l.id], priority: 'low' }), c = await mk();
  assert.equal(ok(await mgr.post(url + '/tasks/plan', { task_ids: [a.id, b.id], priority: 'low', add_label: l.id })).changed, 1);
  const z = await get(a);
  assert.deepEqual([z.priority, z.version, names(z)], ['low', a.version + 1, ['bulk', 'own']]);
  assert.deepEqual((await lastAudit()).new_value, { priority: 'low', task_labels: ['bulk', 'own'] });
  assert.equal(ok(await mgr.post(url + '/tasks/plan', { task_ids: [c.id], add_label: l.id })).changed, 1);
  assert.equal((await get(c)).version, c.version + 1);
  assert.equal((await mgr.post(url + '/tasks/plan', { task_ids: [c.id, other.task.id], type: 'bug' })).status, 404);
  assert.equal((await get(c)).type, 'task');
  assert.equal((await ali.post(url + '/tasks/plan', { task_ids: [c.id], type: 'bug' })).status, 403);
});

test('filters, search by number and order by priority', async () => {
  const l = await label('filter'), extra = { labels: [l.id] };
  const low = await mk({ ...extra, priority: 'low', planned_due: '2030-01-01' }), late = await mk({ ...extra, priority: 'high', planned_due: '2030-02-01', type: 'bug' });
  const none = await mk({ ...extra, priority: 'high' }), soon = await mk({ ...extra, priority: 'high', planned_due: '2030-01-05' }), top = await mk({ ...extra, priority: 'urgent' });
  const q = 'label=' + l.id;
  assert.deepEqual(await list(q), [low, late, none, soon, top].map(z => z.id));
  assert.deepEqual(await list(q + '&sort=priority'), [top, soon, late, none, low].map(z => z.id));
  assert.deepEqual(await list(q + '&sort=priority&limit=2&offset=1'), [soon, late].map(z => z.id));
  assert.deepEqual(await list(q + '&priority=high&type=bug'), [late.id]);
  for (const [s, found] of [[`ERP-1-${late.number}`, 1], [`erp-1-${late.number}`, 1], [String(late.number), 1], [String(late.number).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]), 1], [`B1-${late.number}`, 0], ['ERP-1', 0], ['999999999999', 0]])
    assert.deepEqual(await list(`q=${encodeURIComponent(s)}`), found ? [late.id] : [], s);
  const titled = await mk({ title_en: `Error ${late.number} on save` });
  assert.deepEqual(await list('q=' + late.number), [late.id, titled.id]);
  for (const bad of ['priority=x', 'type=x', 'sort=title']) assert.equal((await mgr.get(`${url}/tasks?${bad}`)).status, 400);
});

test('board, my tasks and notifications carry the number, priority, type, labels and project code', async () => {
  const l = await label('seen', 'green'), x = await mk({ assignee_id: aliId, priority: 'high', type: 'bug', labels: [l.id] }), plain = await mk({ assignee_id: aliId });
  const want = { number: x.number, priority: 'high', type: 'bug', labels: [{ id: l.id, name: 'seen', color: 'green' }] };
  const part = o => ({ number: o.number, priority: o.priority, type: o.type, labels: o.labels });
  const plan = ok(await ali.get(url + '/plan')).tasks, mine = ok(await ali.get('/me/tasks')).tasks, news = ok(await ali.get('/me/notifications')).rows;
  assert.deepEqual(part(plan.find(z => z.id === x.id)), want);
  assert.deepEqual(part(mine.find(z => z.id === x.id)), want);
  assert.deepEqual(mine.find(z => z.id === plain.id).labels, []);
  assert.deepEqual(part(news.find(z => z.number === x.number)), want);
  assert.deepEqual([mine[0].project_code, news[0].project_code], ['ERP-1', 'ERP-1']);
});

test('another project: its labels do not exist here; an archived task or project is not changed', async () => {
  const x = await mk(), l = await label('here');
  for (const [m, path, body] of [['PATCH', `/labels/${other.label.id}`, { name: 'x' }], ['DELETE', `/labels/${other.label.id}`], ['PATCH', `/tasks/${x.id}`, { labels: [other.label.id], version: x.version }],
    ['POST', '/tasks', { title_ar: 'x', title_en: 'x', component_id: comp.id, labels: [other.label.id] }], ['POST', '/tasks/plan', { task_ids: [x.id], add_label: other.label.id }]])
    assert.equal((await mgr.call(m, url + path, body)).data.error, 'label_not_found', `${m} ${path}`);
  for (const [m, path, body] of [['GET', '/labels'], ['POST', '/labels', { name: 'x' }], ['PATCH', `/labels/${other.label.id}`, { name: 'x' }], ['DELETE', `/labels/${other.label.id}`]])
    assert.deepEqual((await mgr.call(m, other.url + path, body)).data, { error: 'project_not_found' });
  assert.deepEqual(await list('label=' + other.label.id), []);
  assert.equal(ok(await admin.get(other.url + '/labels')).labels[0].name, 'theirs');

  await mgr.post(`${url}/tasks/${x.id}/archive`);
  assert.equal((await patch(mgr, await get(x), { labels: [l.id] })).data.error, 'item_archived');
  ok(await mgr.patch(url, { status: 'archived' }));
  for (const [m, path, body] of [['POST', '/labels', { name: 'x' }], ['PATCH', `/labels/${l.id}`, { name: 'x' }], ['DELETE', `/labels/${l.id}`]])
    assert.equal((await mgr.call(m, url + path, body)).data.error, 'project_archived');
  assert.equal((await mgr.get(url + '/labels')).status, 200);
});
