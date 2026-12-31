import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, admin, A, B, memberId;
const as = {};
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };

async function project(code) {
  const url = '/projects/' + ok(await admin.post('/projects', { code, name_ar: 'م', name_en: code }), 201).id;
  const group = ok(await admin.post(url + '/groups', { name_ar: 'م', name_en: 'G' }), 201), comp = ok(await admin.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: group.id }), 201);
  const task = async (extra = {}) => { const x = ok(await admin.post(url + '/tasks', { title_ar: 'مهمة ' + code, title_en: 'T', component_id: comp.id, ...extra }), 201); return { ...x, list: `${url}/tasks/${x.id}/checklist` }; };
  return { url, group, comp, task };
}
const add = async (task, text, c = admin) => ok(await c.post(task.list, { text }), 201);
const items = async (task, c = admin) => ok(await c.get(task.list)).items;
const texts = async task => (await items(task)).map(x => x.text);
const log = async () => (await t.pool.query(`SELECT action, label, old_value, new_value FROM audit_log WHERE entity = 'checklist' ORDER BY seq DESC LIMIT 1`)).rows[0];

before(async () => {
  t = await start();
  await t.addUser('root', { admin: true });
  admin = await t.signIn('root');
  A = await project('AA');
  B = await project('BB');
  for (const role of ['manager', 'member', 'observer', 'client']) {
    const id = await t.addUser(role);
    if (role === 'member') memberId = id;
    ok(await admin.post(A.url + '/members', { user_id: id, role }), 201);
    as[role] = await t.signIn(role);
  }
  as.outsider = (await t.addUser('outsider'), await t.signIn('outsider'));
});
after(() => t.stop());

test('add, tick, rename, move, remove; each change is in the audit trail in words', async () => {
  const x = await A.task();
  assert.deepEqual(await items(x), []);
  const a = await add(x, ' first \u202E'), b = await add(x, 'second'), c = await add(x, 'third');
  assert.deepEqual([a.text, a.done_at, a.done_by_name], ['first', null, null]);
  assert.deepEqual(await log(), { action: 'create', label: 'مهمة AA', old_value: null, new_value: { item: 'third' } });

  const done = ok(await admin.patch(`${x.list}/${b.id}`, { done: true }));
  assert.ok(done.done_at);
  assert.equal(done.done_by_name, 'root name');
  assert.deepEqual((await log()).new_value, { item: 'second', done: true });
  assert.deepEqual(ok(await admin.patch(`${x.list}/${b.id}`, { done: false })).done_at, null);

  ok(await admin.patch(`${x.list}/${a.id}`, { text: 'one' }));
  assert.deepEqual([(await log()).old_value, (await log()).new_value], [{ item: 'first' }, { item: 'one' }]);

  ok(await admin.patch(`${x.list}/${c.id}`, { move: 'up' }));
  assert.deepEqual((await log()).new_value, { item: 'third', position: 2 });
  assert.deepEqual(await texts(x), ['one', 'third', 'second']);
  await add(x, 'last');
  assert.deepEqual(await texts(x), ['one', 'third', 'second', 'last']);

  ok(await admin.del(`${x.list}/${c.id}`));
  assert.deepEqual(await log(), { action: 'remove', label: 'مهمة AA', old_value: { item: 'third' }, new_value: null });
  assert.equal((await admin.del(`${x.list}/${c.id}`)).data.error, 'checklist_item_not_found');
  assert.deepEqual(await texts(x), ['one', 'second', 'last']);
  assert.equal(ok(await admin.get('/audit/verify')).ok, true);
});

test('what is so already changes and records nothing; the first tick keeps its name and time', async () => {
  const x = await A.task({ assignee_id: memberId }), a = await add(x, 'a');
  const first = ok(await as.member.patch(`${x.list}/${a.id}`, { done: true }));
  const n = async () => (await t.pool.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n, before = await n();
  assert.deepEqual(ok(await admin.patch(`${x.list}/${a.id}`, { done: true })), first);
  for (const body of [{ text: 'a' }, { move: 'up' }, { move: 'down' }]) ok(await admin.patch(`${x.list}/${a.id}`, body));
  assert.equal(await n(), before);
  // the task itself is untouched: no percent, no new version
  const task = ok(await admin.get(`${A.url}/tasks/number/${x.number}`)).task;
  assert.deepEqual([task.percent, task.version], [0, x.version]);
});

test('limits and wrong input', async () => {
  const x = await A.task(), a = await add(x, 'x'.repeat(300)), e = async r => (await r).data.error;
  assert.equal(await e(admin.post(x.list, { text: 'x'.repeat(301) })), 'field_too_long');
  assert.equal(await e(admin.post(x.list, { text: '  ' })), 'field_required');
  assert.equal(await e(admin.post(x.list, {})), 'field_required');
  assert.equal(await e(admin.post(x.list, { text: 'a', done: true })), 'unknown_field');
  assert.equal(await e(admin.patch(`${x.list}/${a.id}`, { done: 'yes' })), 'invalid_field');
  assert.equal(await e(admin.patch(`${x.list}/${a.id}`, { move: 'top' })), 'invalid_field');
  assert.equal(await e(admin.patch(`${x.list}/${a.id}`, {})), 'nothing_to_change');
  assert.equal((await admin.patch(`${x.list}/abc`, { done: true })).status, 404);
  await t.pool.query(`INSERT INTO checklist_items(project_id, task_id, text, sort) SELECT $1, $2, 'n', g FROM generate_series(1, 95) g`, [x.project_id, x.id]);
  // 96 there: of ten added at once four fit
  const r = await Promise.all(Array.from({ length: 10 }, (_, i) => admin.post(x.list, { text: 'late ' + i })));
  assert.deepEqual([r.filter(z => z.status === 201).length, r.filter(z => z.data.error === 'checklist_full' && z.data.max === 100).length], [4, 6]);
  assert.equal((await items(x)).length, 100);
});

test('several people at once: every tick counts, and moving never loses or doubles a place', async () => {
  const x = await A.task({ assignee_id: memberId }), all = [];
  for (let i = 0; i < 8; i++) all.push(await add(x, 'i' + i));
  const who = [admin, as.manager, as.member];
  const r = await Promise.all([...all.map((a, i) => who[i % 3].patch(`${x.list}/${a.id}`, { done: true })), as.manager.patch(`${x.list}/${all[0].id}`, { done: true }),
    admin.patch(`${A.url}/tasks/${x.id}`, { percent: 40, version: x.version })]);
  assert.deepEqual(r.map(z => z.status), r.map(() => 200));
  assert.ok((await items(x)).every(z => z.done_at && z.done_by_name));
  const m = await Promise.all(all.flatMap((a, i) => [who[i % 3].patch(`${x.list}/${a.id}`, { move: 'up' }), who[(i + 1) % 3].patch(`${x.list}/${a.id}`, { move: 'down' })]));
  assert.ok(m.every(z => z.status === 200));
  assert.deepEqual((await texts(x)).sort(), all.map(a => a.text));
  assert.equal((await t.pool.query('SELECT count(DISTINCT sort)::int AS n FROM checklist_items WHERE task_id = $1', [x.id])).rows[0].n, 8);
});

test('who may: managers everywhere, members on their own tasks, observers read, clients see nothing', async () => {
  const mine = await A.task({ assignee_id: memberId }), other = await A.task();
  const a = await add(mine, 'a', as.member), b = await add(other, 'b', as.manager);
  ok(await as.member.patch(`${mine.list}/${a.id}`, { done: true }));
  for (const [c, x, item] of [['member', other, b], ['observer', mine, a], ['client', mine, a]]) {
    for (const [m, path, body] of [['POST', '', { text: 'x' }], ['PATCH', '/' + item.id, { done: false }], ['PATCH', '/' + item.id, { text: 'x' }], ['PATCH', '/' + item.id, { move: 'up' }], ['DELETE', '/' + item.id]]) {
      const r = await as[c].call(m, x.list + path, body);
      assert.deepEqual([r.status, r.data.error], [403, 'forbidden'], `${c} ${m}`);
      if (c === 'member') assert.equal(r.data.reason, 'not_assigned');
    }
    assert.equal((await as[c].get(x.list)).status, c === 'client' ? 403 : 200);
  }
  assert.deepEqual([(await items(mine))[0].done_by_name, (await texts(other))], ['member name', ['b']]);
});

test('ids of another project or another task do not exist here', async () => {
  const x = await A.task(), y = await A.task(), z = await B.task(), a = await add(x, 'secret'), own = await add(y, 'own');
  const calls = item => [['PATCH', '/' + item.id, { done: true }], ['PATCH', '/' + item.id, { move: 'up' }], ['DELETE', '/' + item.id]];
  for (const [m, path, body] of [['GET', ''], ['POST', '', { text: 'x' }], ...calls(a)]) {
    assert.equal((await as.outsider.call(m, x.list + path, body)).data.error, 'project_not_found');
    assert.equal((await admin.call(m, `${B.url}/tasks/${x.id}/checklist${path}`, body)).data.error, 'task_not_found');
  }
  for (const list of [y.list, z.list]) for (const [m, path, body] of calls(a)) assert.equal((await admin.call(m, list + path, body)).data.error, 'checklist_item_not_found');
  assert.deepEqual([(await items(x))[0].done_at, (await items(y))[0].id], [null, own.id]);
  await assert.rejects(t.pool.query('INSERT INTO checklist_items(project_id, task_id, text) VALUES ($1, $2, $3)', [z.project_id, x.id, 'x']), /foreign key/);
  // the same check as in unit.test.js
  const src = fs.readFileSync(new URL('../src/services/checklist.js', import.meta.url), 'utf8');
  const sql = [...src.matchAll(/`([^`]*)`|'((?:SELECT|INSERT|UPDATE|DELETE)[^']*)'/g)].map(m => m[1] ?? m[2]).filter(s => /\b(FROM|INTO|UPDATE) /.test(s));
  assert.ok(sql.length > 6);
  for (const s of sql) assert.match(s, /project_id/);
});

test('an archived task, parent or project is read-only', async () => {
  const P = await project('CC'), x = await P.task(), a = await add(x, 'a');
  const refused = async code => {
    for (const [m, path, body] of [['POST', '', { text: 'x' }], ['PATCH', '/' + a.id, { done: true }], ['DELETE', '/' + a.id]]) assert.equal((await admin.call(m, x.list + path, body)).data.error, code);
    assert.equal((await items(x)).length, 1);
  };
  for (const [path, code] of [[`/tasks/${x.id}`, 'item_archived'], [`/components/${P.comp.id}`, 'parent_archived'], [`/groups/${P.group.id}`, 'parent_archived']]) {
    ok(await admin.post(P.url + path + '/archive'));
    await refused(code);
    ok(await admin.post(P.url + path + '/restore'));
  }
  ok(await admin.patch(P.url, { status: 'archived' }));
  await refused('project_archived');
});
