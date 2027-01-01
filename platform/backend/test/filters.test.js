// Saved filters of the task list and the board.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, admin, mgr, mgrId, ali, aliId, sara, saraId, obs, client, outsider, pid, url, comp, group;
before(async () => {
  t = await start();
  await t.addUser('root', { admin: true });
  const ids = {};
  for (const n of ['mgr', 'ali', 'sara', 'obs', 'client', 'outsider']) ids[n] = await t.addUser(n);
  ({ mgr: mgrId, ali: aliId, sara: saraId } = ids);
  [admin, mgr, ali, sara, obs, client, outsider] = await Promise.all(['root', 'mgr', 'ali', 'sara', 'obs', 'client', 'outsider'].map(n => t.signIn(n)));
  const p = await project('f1'); pid = p.id; url = p.url; comp = p.comp; group = p.group;
  for (const [n, role] of [['ali', 'member'], ['sara', 'member'], ['obs', 'observer'], ['client', 'client']]) ok(await mgr.post(url + '/members', { user_id: ids[n], role }));
});
after(() => t.stop());
const ok = r => { assert.ok(r.status < 300, JSON.stringify(r)); return r.data; };
const fails = (r, status, error, extra = {}) => assert.deepEqual([r.status, r.data], [status, { error, ...extra }]);
async function project(code) {
  const id = ok(await admin.post('/projects', { code, name_ar: 'أ', name_en: 'A', manager_ids: [mgrId] })).id, u = '/projects/' + id;
  const g = ok(await mgr.post(u + '/groups', { name_ar: 'م', name_en: 'G' }));
  return { id, url: u, group: g, comp: ok(await mgr.post(u + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id })) };
}
const mk = async (extra = {}) => ok(await mgr.post(url + '/tasks', { title_ar: 'مهمة', title_en: 'Task', component_id: comp.id, ...extra }));
const save = (c, name, fields, more = {}) => c.post(url + '/filters', { name, fields, ...more });
const all = async (c, u = url) => ok(await c.get(u + '/filters'));
const one = async (c, id) => (await all(c)).filters.find(f => f.id === id);
const trail = async () => ok(await admin.get('/audit?entity=filter')).rows;
const NO = { permission: 'structure.edit' };

test('every field follows the rules of the list, unknown ones are refused', async () => {
  const label = ok(await mgr.post(url + '/labels', { name: 'ui' }));
  const good = { q: ['login', ' x '], component_id: [comp.id, String(comp.id)], assignee: ['me', 'none', aliId, String(aliId)], priority: ['urgent', 'low'], type: ['bug'], label: [label.id], test_status: ['retest'],
    review_status: ['in_review'], schedule: ['open', 'overdue', 'at_risk', 'on_track', 'no_date', 'done'], archived: ['1'], sort: ['priority'] };
  const bad = { q: ['', '  ', 5, null], component_id: [0, -1, 1.5, 'x', '', null, [1]], assignee: ['mine', 0, '', null], priority: ['p1', null], type: ['x'], label: ['ui', 0], test_status: ['x'], review_status: [''], schedule: ['late', null], archived: ['0', true, 1], sort: ['title'] };
  for (const [k, values] of Object.entries(good)) for (const v of values) {
    const f = ok(await save(ali, 'good', { [k]: v })), want = typeof v === 'string' && /^(component_id|label|assignee)$/.test(k) && /^\d+$/.test(v) ? Number(v) : typeof v === 'string' ? v.trim() : v;
    assert.deepEqual([(await one(ali, f.id)).fields, (await one(ali, f.id)).board], [{ [k]: want }, !['archived', 'sort'].includes(k)], k);
    assert.equal((await ali.get(`${url}/tasks?${new URLSearchParams(f.fields)}`)).status, 200, `the list knows ${k}=${v}`);
    ok(await ali.del(`${url}/filters/${f.id}`));
  }
  for (const [k, values] of Object.entries(bad)) for (const v of values) {
    const r = await save(ali, 'bad', { [k]: v });
    assert.deepEqual([r.status, r.data.field], [400, k], `${k}=${JSON.stringify(v)}`);
  }
  for (const k of ['component_id', 'assignee', 'priority', 'type', 'label', 'test_status', 'review_status', 'schedule', 'sort']) fails(await ali.get(`${url}/tasks?${k}=x`), 400, 'invalid_field', { field: k });
  fails(await save(ali, 'bad', { q: 'x'.repeat(101) }), 400, 'field_too_long', { field: 'q', max: 100 });
  for (const k of ['group_id', 'limit', 'offset', 'saved', '__proto__x']) fails(await save(ali, 'bad', { [k]: 1 }), 400, 'unknown_field', { field: k });
  for (const f of [{}, [], null, 'q=x']) assert.equal((await save(ali, 'bad', f)).data.error, 'nothing_to_change');
  fails(await ali.post(url + '/filters', { name: 'x' }), 400, 'field_required', { field: 'fields' });
  fails(await save(ali, ' ', { q: 'x' }), 400, 'field_required', { field: 'name' });
  fails(await save(ali, 'x'.repeat(61), { q: 'x' }), 400, 'field_too_long', { field: 'name', max: 60 });
  fails(await save(ali, 'x', { q: 'x' }, { shared: 'yes' }), 400, 'invalid_field', { field: 'shared' });
  fails(await save(ali, 'x', { q: 'x' }, { owner_id: mgrId }), 400, 'unknown_field', { field: 'owner_id' });
});

test('"me" is stored as it is and means whoever uses the filter; "open" is everything but done', async () => {
  const a = await mk({ assignee_id: aliId }), s = await mk({ assignee_id: saraId, planned_due: '2020-01-01' }), done = await mk({ assignee_id: saraId });
  ok(await mgr.patch(`${url}/tasks/${done.id}`, { percent: 100, version: done.version }));
  const f = ok(await save(mgr, 'mine', { assignee: 'me', schedule: 'open' }, { shared: true }));
  for (const [c, want] of [[ali, [a.id]], [sara, [s.id]], [obs, []]]) {
    const seen = await one(c, f.id);
    assert.deepEqual(seen.fields, { assignee: 'me', schedule: 'open' });
    assert.deepEqual(ok(await c.get(`${url}/tasks?${new URLSearchParams(seen.fields)}`)).tasks.map(x => x.id), want);
  }
  // the ready-made ones are filters of the list too
  const { builtin } = await all(sara), found = {};
  for (const b of builtin) found[b.key] = ok(await sara.get(`${url}/tasks?${new URLSearchParams(b.fields)}`)).tasks.map(x => x.id);
  assert.deepEqual(found, { my_open: [s.id], my_overdue: [s.id], overdue: [s.id], at_risk: [], in_review: [], unassigned: [], no_date: [a.id] });
  ok(await mgr.del(`${url}/filters/${f.id}`));
});

test('personal ones belong to one person; shared ones to the project, changed by their owner or with structure.edit', async () => {
  const mine = ok(await save(ali, 'Mine', { priority: 'high' }));
  assert.equal(mine.shared, false);
  for (const c of [mgr, admin, sara]) {
    assert.equal(await one(c, mine.id), undefined);
    fails(await c.patch(`${url}/filters/${mine.id}`, { name: 'x' }), 404, 'filter_not_found');
    fails(await c.del(`${url}/filters/${mine.id}`), 404, 'filter_not_found');
    fails(await c.put(url + '/filters/default', { page: 'list', use: mine.id }), 404, 'filter_not_found');
  }
  for (const c of [ali, obs]) fails(await save(c, 'Ours', { type: 'bug' }, { shared: true }), 403, 'forbidden', NO);
  fails(await ali.patch(`${url}/filters/${mine.id}`, { shared: true }), 403, 'forbidden', NO);
  const own = ok(await save(obs, 'of an observer', { type: 'bug' }));
  ok(await obs.patch(`${url}/filters/${own.id}`, { fields: { type: 'task' } })); ok(await obs.del(`${url}/filters/${own.id}`));

  const ours = ok(await save(mgr, 'Ours', { type: 'bug' }, { shared: true }));
  for (const [c, may] of [[ali, false], [obs, false], [mgr, true], [admin, true]]) { const f = await one(c, ours.id); assert.deepEqual([f.name, f.may_change, f.mine, f.owner_name], ['Ours', may, c === mgr, 'mgr name']); }
  for (const c of [ali, obs]) {
    fails(await c.patch(`${url}/filters/${ours.id}`, { name: 'x' }), 403, 'forbidden', NO);
    fails(await c.del(`${url}/filters/${ours.id}`), 403, 'forbidden', NO);
  }
  ok(await admin.patch(`${url}/filters/${ours.id}`, { name: 'Bugs' }));
  // an owner who may no longer edit the structure still has a say over their own, but does not share again
  await t.pool.query(`UPDATE saved_filters SET shared = true WHERE id = $1`, [mine.id]);
  assert.equal((await one(ali, mine.id)).may_change, true);
  ok(await ali.patch(`${url}/filters/${mine.id}`, { fields: { priority: 'low' } }));
  ok(await ali.patch(`${url}/filters/${mine.id}`, { shared: false }));
  fails(await ali.patch(`${url}/filters/${mine.id}`, { shared: true }), 403, 'forbidden', NO);
  assert.equal(await one(mgr, mine.id), undefined);
  for (const [m, p, b] of [['GET', ''], ['POST', '', { name: 'x', fields: { q: 'x' } }], ['PUT', '/default', { page: 'list', use: null }], ['PATCH', '/' + ours.id, { name: 'x' }], ['DELETE', '/' + ours.id]]) {
    fails(await client.call(m, url + '/filters' + p, b), 403, 'forbidden', { permission: 'task.view' });
    fails(await outsider.call(m, url + '/filters' + p, b), 404, 'project_not_found');
  }
  ok(await ali.del(`${url}/filters/${mine.id}`));
  ok(await mgr.del(`${url}/filters/${ours.id}`));
});

test('the trail has the shared ones, with names, and nothing of the personal ones', async () => {
  const n = (await trail()).length, label = ok(await mgr.post(url + '/labels', { name: 'screens' }));
  const f = ok(await save(mgr, 'Trail', { label: label.id, assignee: aliId, archived: '1' }));
  ok(await mgr.patch(`${url}/filters/${f.id}`, { name: 'Trail 2' }));
  ok(await mgr.put(url + '/filters/default', { page: 'list', use: f.id }));
  assert.equal((await trail()).length, n);
  ok(await mgr.patch(`${url}/filters/${f.id}`, { shared: true }));
  ok(await mgr.patch(`${url}/filters/${f.id}`, { shared: true }));          // nothing changed
  ok(await mgr.patch(`${url}/filters/${f.id}`, { name: 'Trail 3', fields: { label: label.id, assignee: 'me' } }));
  ok(await mgr.patch(`${url}/filters/${f.id}`, { shared: false }));
  ok(await mgr.patch(`${url}/filters/${f.id}`, { shared: true }));
  ok(await mgr.del(`${url}/filters/${f.id}`));
  const rows = (await trail()).slice(0, -n || undefined).map(r => [r.action, r.label, r.old_value, r.new_value]).reverse();
  const last = { name: 'Trail 3', label: 'screens', assignee: 'me' };
  assert.deepEqual(rows, [['share', 'Trail 2', null, { name: 'Trail 2', label: 'screens', assignee_id: aliId, archived: true }],
    ['update', 'Trail 3', { name: 'Trail 2', archived: true, assignee_id: aliId, assignee: null }, { name: 'Trail 3', archived: null, assignee_id: null, assignee: 'me' }],
    ['unshare', 'Trail 3', last, null], ['share', 'Trail 3', null, last], ['remove', 'Trail 3', last, null]]);
  assert.equal((await all(mgr)).defaults.list, null, 'a removed filter is no default');
});

test('names are unique per owner, and the limits hold, also for many requests at once', async () => {
  const f = ok(await save(ali, 'Late', { schedule: 'overdue' })), g = ok(await save(ali, 'Other', { schedule: 'overdue' }));
  fails(await save(ali, ' lATE', { q: 'x' }), 409, 'filter_name_taken');
  fails(await ali.patch(`${url}/filters/${g.id}`, { name: 'LATE' }), 409, 'filter_name_taken');
  ok(await ali.patch(`${url}/filters/${f.id}`, { name: 'late' }));
  const same = ok(await save(mgr, 'Late', { q: 'x' }));
  const twins = await Promise.all([1, 2].map(() => save(sara, 'twin', { q: 'x' })));
  assert.deepEqual(twins.map(r => r.status).sort(), [201, 409]);
  for (const [c, x] of [[ali, f], [ali, g], [mgr, same], [sara, twins.find(r => r.status === 201).data]]) ok(await c.del(`${url}/filters/${x.id}`));

  const many = async (c, more) => (await Promise.all(Array.from({ length: 34 }, (_, i) => save(c, `n${more.shared ? 's' : ''}${i}`, { q: 'x' }, more)))), made = [];
  for (const [c, more, error] of [[mgr, {}, 'too_many_filters'], [mgr, { shared: true }, 'too_many_shared_filters']]) {
    const r = await many(c, more);
    made.push(...r.filter(x => x.status === 201).map(x => x.data));
    assert.equal(r.filter(x => x.status === 201).length, 30);
    for (const x of r.filter(y => y.status !== 201)) fails(x, 409, error, { max: 30 });
  }
  const personal = made.find(x => !x.shared), shared = made.find(x => x.shared);
  fails(await mgr.patch(`${url}/filters/${personal.id}`, { shared: true }), 409, 'too_many_shared_filters', { max: 30 });
  fails(await mgr.patch(`${url}/filters/${shared.id}`, { shared: false }), 409, 'too_many_filters', { max: 30 });
  fails(await save(admin, 'x', { q: 'x' }, { shared: true }), 409, 'too_many_shared_filters', { max: 30 });
  ok(await ali.del(`${url}/filters/${ok(await save(ali, 'own room', { q: 'x' })).id}`));             // the limit is each person's own
  for (const x of made) ok(await mgr.del(`${url}/filters/${x.id}`));
});

test('a label, component or person that is gone: the filter opens without that part and says so, and is whole again when it comes back', async () => {
  const label = ok(await mgr.post(url + '/labels', { name: 'short' })), c2 = ok(await mgr.post(url + '/components', { name_ar: 'ك٢', name_en: 'C2', group_id: group.id }));
  const f = ok(await save(mgr, 'parts', { label: label.id, component_id: c2.id, assignee: saraId, priority: 'high' }, { shared: true }));
  const state = async () => { const x = await one(ali, f.id); return [x.fields, x.gone]; };
  assert.deepEqual((await one(ali, f.id)).names, { label: 'short', assignee: 'sara name' });
  assert.deepEqual(await state(), [{ label: label.id, component_id: c2.id, assignee: saraId, priority: 'high' }, {}]);

  ok(await mgr.post(`${url}/components/${c2.id}/archive`));
  assert.deepEqual(await state(), [{ label: label.id, assignee: saraId, priority: 'high' }, { component_id: c2.id }]);
  fails(await save(ali, 'x', { component_id: c2.id }), 409, 'filter_part_gone', { field: 'component_id' });
  ok(await mgr.post(`${url}/components/${c2.id}/restore`));
  ok(await mgr.post(`${url}/groups/${group.id}/archive`));
  assert.deepEqual((await state())[1], { component_id: c2.id });
  ok(await mgr.post(`${url}/groups/${group.id}/restore`));

  ok(await mgr.patch(`${url}/members/${saraId}`, { role: 'observer' }));                             // no work is given to an observer
  assert.deepEqual((await state())[1], { assignee: saraId });
  ok(await mgr.del(`${url}/members/${saraId}`));
  assert.deepEqual((await state())[1], { assignee: saraId });
  fails(await mgr.patch(`${url}/filters/${f.id}`, { fields: { assignee: saraId } }), 409, 'filter_part_gone', { field: 'assignee' });
  ok(await mgr.post(url + '/members', { user_id: saraId, role: 'member' }));
  assert.deepEqual((await state())[1], {});
  await t.pool.query('UPDATE users SET is_active = false WHERE id = $1', [saraId]);                // a disabled account keeps its tasks
  assert.deepEqual((await state())[1], {});
  await t.pool.query('UPDATE users SET is_active = true WHERE id = $1', [saraId]);

  ok(await mgr.del(`${url}/labels/${label.id}`));
  assert.deepEqual(await state(), [{ component_id: c2.id, assignee: saraId, priority: 'high' }, { label: label.id }]);
  ok(await mgr.patch(`${url}/filters/${f.id}`, { name: 'parts 2' }));                                // renaming does not ask about the parts
  ok(await mgr.patch(`${url}/filters/${f.id}`, { fields: { priority: 'high' } }));
  assert.deepEqual(await state(), [{ priority: 'high' }, {}]);
  ok(await mgr.del(`${url}/filters/${f.id}`));
});

test('the default of a page: ready-made or saved, for one person, and none when it can no longer be used', async () => {
  const set = (c, page, use) => c.put(url + '/filters/default', { page, use }), of = async c => (await all(c)).defaults;
  assert.deepEqual(await of(ali), { list: null, board: null });
  const f = ok(await save(mgr, 'start', { priority: 'high' }, { shared: true })), list = ok(await save(ali, 'old ones', { archived: '1' }));
  ok(await set(ali, 'list', 'my_open')); ok(await set(ali, 'board', f.id));
  assert.deepEqual([await of(ali), await of(mgr)], [{ list: 'my_open', board: f.id }, { list: null, board: null }]);
  ok(await set(ali, 'list', list.id));
  fails(await set(ali, 'board', list.id), 409, 'filter_list_only');
  for (const [b, field] of [[{ page: 'gantt', use: null }, 'page'], [{ page: 'list', use: 'x' }, 'use'], [{ page: 'list', use: 'toString' }, 'use'], [{ page: 'list', use: true }, 'use']]) fails(await ali.put(url + '/filters/default', b), 400, 'invalid_field', { field });
  fails(await ali.put(url + '/filters/default', { page: 'list' }), 400, 'field_required', { field: 'use' });
  fails(await set(ali, 'list', 999999), 404, 'filter_not_found');
  // it gets a field the board does not have
  ok(await mgr.patch(`${url}/filters/${f.id}`, { fields: { sort: 'priority' } }));
  assert.equal((await of(ali)).board, null);
  ok(await mgr.patch(`${url}/filters/${f.id}`, { fields: { priority: 'high' } }));
  assert.equal((await of(ali)).board, f.id);
  ok(await mgr.patch(`${url}/filters/${f.id}`, { shared: false }));
  assert.equal((await of(ali)).board, null);
  ok(await mgr.del(`${url}/filters/${f.id}`));
  ok(await set(ali, 'list', null));
  assert.deepEqual(await of(ali), { list: null, board: null });
  ok(await ali.del(`${url}/filters/${list.id}`));
});

test('leaving and coming back: personal filters and the default are there again; shared ones stay meanwhile', async () => {
  const f = ok(await save(sara, 'keep me', { type: 'bug' })); ok(await sara.put(url + '/filters/default', { page: 'list', use: f.id }));
  const s = ok(await save(sara, 'left behind', { type: 'bug' })); await t.pool.query('UPDATE saved_filters SET shared = true WHERE id = $1', [s.id]);
  ok(await mgr.del(`${url}/members/${saraId}`));
  fails(await sara.get(url + '/filters'), 404, 'project_not_found');
  assert.deepEqual((await all(mgr)).filters.map(x => [x.name, x.owner_name]), [['left behind', 'sara name']]);
  ok(await mgr.post(url + '/members', { user_id: saraId, role: 'member' }));
  const back = await all(sara);
  assert.deepEqual([back.filters.map(x => x.name), back.defaults.list], [['keep me', 'left behind'], f.id]);
  ok(await mgr.del(`${url}/filters/${s.id}`)); ok(await sara.del(`${url}/filters/${f.id}`));
});

test('another project: its filters, components, labels and people do not exist here', async () => {
  const other = await project('f2'), theirs = ok(await mgr.post(other.url + '/filters', { name: 'theirs', fields: { q: 'x' }, shared: true })), label = ok(await mgr.post(other.url + '/labels', { name: 'l' }));
  fails(await mgr.patch(`${url}/filters/${theirs.id}`, { name: 'x' }), 404, 'filter_not_found');
  fails(await mgr.del(`${url}/filters/${theirs.id}`), 404, 'filter_not_found');
  fails(await mgr.put(url + '/filters/default', { page: 'list', use: theirs.id }), 404, 'filter_not_found');
  const outsiderId = ok(await outsider.get('/auth/me')).user.id;
  for (const [field, v] of [['component_id', other.comp.id], ['label', label.id], ['assignee', outsiderId]]) fails(await save(mgr, 'x', { [field]: v }), 409, 'filter_part_gone', { field });
  assert.deepEqual((await all(mgr)).filters, []);
  await assert.rejects(t.pool.query(`INSERT INTO filter_defaults(project_id, user_id, page, filter_id) VALUES ($1,$2,'list',$3)`, [pid, mgrId, theirs.id]), /foreign key/);
});

test('an archived project: filters are used, not saved', async () => {
  const p = await project('f3'), f = ok(await mgr.post(p.url + '/filters', { name: 'a', fields: { q: 'x' } }));
  ok(await mgr.put(p.url + '/filters/default', { page: 'list', use: f.id }));
  ok(await mgr.patch(p.url, { status: 'archived' }));
  const d = await all(mgr, p.url);
  assert.deepEqual([d.filters.length, d.defaults.list, d.builtin.length], [1, f.id, 7]);
  for (const [m, path, b] of [['POST', '', { name: 'b', fields: { q: 'x' } }], ['PATCH', '/' + f.id, { name: 'b' }], ['DELETE', '/' + f.id], ['PUT', '/default', { page: 'list', use: null }]]) fails(await mgr.call(m, p.url + '/filters' + path, b), 409, 'project_archived');
});
