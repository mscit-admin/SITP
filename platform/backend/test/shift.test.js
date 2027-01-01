// New dates on the Gantt chart: what they do to the tasks that wait, and the route that saves them.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';
import { moveBy, shiftTasks, stampOf } from '../src/services/shift.js';
import { addDays, makeCalendar } from '../src/services/workdays.js';

// Friday and Saturday off, and Tuesday 15 January 2030. 2030-01-06 is a Sunday.
const cal = makeCalendar({ weekend: [5, 6], holidays: ['2030-01-15'] });
const J = n => `2030-01-${String(n).padStart(2, '0')}`;
const T = (id, s, d, extra) => ({ id, version: 1, percent: 0, planned_start: s && J(s), planned_due: d && J(d), ...extra });
const dep = (...pairs) => pairs.map(([depends_on_id, task_id]) => ({ task_id, depends_on_id }));
const run = (tasks, deps, id, to, followers = true) => shiftTasks({ tasks, dependencies: dep(...deps) }, cal, id, to, followers)
  .map(t => [t.id, ...[t.planned_start, t.planned_due].map(d => d && (d.startsWith('2030-01') ? Number(d.slice(8)) : d))]);
const dates = x => [x.planned_start, x.planned_due].map(d => d && Number(d.slice(8)));

test('moving keeps the working days; a day off becomes the next working day', () => {
  const week = T(1, 6, 10);                                // Sunday to Thursday: 5 working days
  assert.deepEqual(dates(moveBy(week, 0, cal)), [6, 10]);
  assert.deepEqual(dates(moveBy(week, 1, cal)), [7, 13]);
  assert.deepEqual(dates(moveBy(week, 5, cal)), [13, 20], 'Friday goes on to Sunday, and the holiday does not count');
  assert.deepEqual(dates(moveBy(T(1, 13, 14), 2, cal)), [16, 17], 'from a holiday to the day after it');
  assert.deepEqual(dates(moveBy(T(1, null, 10), 1, cal)), [null, 13], 'only a due date: it stays that way');
  assert.deepEqual(dates(moveBy(T(1, null, 10), -1, cal)), [null, 9]);
  assert.deepEqual(dates(moveBy(T(1, 6, 11), 1, cal)), [7, 13], 'an end on a day off counts as the working day before');
  assert.deepEqual(dates(moveBy(T(1, 11, 12), 1, cal)), [13, 13], 'a task on days off only has one day');
  assert.deepEqual(moveBy(T(1, 6, 10), -7, cal), { planned_start: '2029-12-30', planned_due: '2030-01-03' });
});

test('followers are pushed as far as needed and keep their working days, in a chain', () => {
  const tasks = [T(1, 6, 7), T(2, 8, 9), T(3, 10, 14), T(4, 20, 21)];
  const chain = [[1, 2], [2, 3], [3, 4]];
  assert.deepEqual(run(tasks, chain, 1, { planned_due: J(8) }), [[1, 6, 8], [2, 9, 10], [3, 13, 16]], 'the last one has room and stays');
  assert.deepEqual(run(tasks, chain, 1, { planned_due: J(8) }, false), [[1, 6, 8]]);
  assert.deepEqual(run([T(1, 6, 7), T(2, 13, 14)], [[1, 2]], 1, { planned_due: J(9) }), [[1, 6, 9]], 'room in between is used first');
  assert.deepEqual(run(tasks, chain, 1, { planned_start: J(6), planned_due: J(7) }), [], 'the same dates are no change');
  assert.deepEqual(run(tasks, chain, 1, { planned_due: J(11) })[1], [2, 13, 14], 'an end pulled to a day off stays exactly there');
});

test('nobody is pulled earlier, or pushed by a task that does not end later', () => {
  const tasks = [T(1, 13, 14), T(2, 16, 17)];
  assert.deepEqual(run(tasks, [[1, 2]], 1, { planned_start: J(6), planned_due: J(7) }), [[1, 6, 7]]);
  // the dates contradicted each other before: moving the first one earlier is no reason to move the other
  const clash = [T(1, 13, 20), T(2, 16, 17)];
  assert.deepEqual(run(clash, [[1, 2]], 1, { planned_due: J(17) }), [[1, 13, 17]]);
  assert.deepEqual(run(clash, [[1, 2]], 1, { planned_start: J(14) }), [[1, 14, 20]]);
  assert.deepEqual(run(clash, [[1, 2]], 1, { planned_due: J(21) }), [[1, 13, 21], [2, 22, 23]]);
});

test('a diamond waits for the later of its two sides, whatever the order of the lists', () => {
  const tasks = [T(1, 6, 6), T(2, 7, 7), T(3, 7, 10), T(4, 13, 13), T(5, 14, 14)], deps = [[1, 2], [1, 3], [2, 4], [3, 4], [4, 5], [1, 4]];
  const want = [[1, 6, 7], [2, 8, 8], [3, 8, 13], [4, 14, 14], [5, 16, 16]], sorted = r => r.sort((a, b) => a[0] - b[0]);
  assert.deepEqual(sorted(run(tasks, deps, 1, { planned_due: J(7) })), want);
  assert.deepEqual(sorted(run(tasks.toReversed(), deps.toReversed(), 1, { planned_due: J(7) })), want);
});

test('finished followers stay and end the chain; only due, only start, without dates, in a circle', () => {
  const done = [T(1, 6, 7), T(2, 8, 9, { percent: 100 }), T(3, 10, 10)];
  assert.deepEqual(run(done, [[1, 2], [2, 3]], 1, { planned_due: J(20) }), [[1, 6, 20]]);
  const due = (d, to) => run([T(1, 6, 7), T(2, null, d)], [[1, 2]], 1, { planned_due: J(to) })[1];
  assert.deepEqual([due(9, 9), due(9, 10), due(9, 11)], [undefined, [2, null, 10], [2, null, 13]], 'may be due on the same day; the chart calls that no contradiction');
  assert.deepEqual(run([T(1, null, 7), T(2, 8, 8)], [[1, 2]], 1, { planned_due: J(8) }), [[1, null, 8], [2, 9, 9]]);
  assert.deepEqual(run([T(1, 6, 7), T(2, 8, null), T(3, 9, 9)], [[1, 2], [2, 3]], 1, { planned_due: J(8) }), [[1, 6, 8], [2, 9, null]]);
  assert.deepEqual(run([T(1, 6, 7), T(2, null, null)], [[1, 2], [1, 77]], 1, { planned_due: J(8) }), [[1, 6, 8]]);
  assert.deepEqual(run([T(1, 6, 7), T(2, 8, 8), T(3, 9, 9)], [[1, 2], [2, 3], [3, 2]], 1, { planned_due: J(8) }), [[1, 6, 8]]);
});

test('the mark of a result follows from tasks, versions and dates, not from their order', () => {
  const a = [T(1, 6, 7), T(2, 8, 9)], mark = stampOf(a);
  assert.equal(stampOf(a.toReversed()), mark);
  for (const b of [[a[0]], [a[0], { ...a[1], version: 2 }], [a[0], T(2, 8, 10)], [a[0], T(3, 8, 9)], []]) assert.notEqual(stampOf(b), mark);
  assert.ok(mark.length <= 20);
});

// ---- the route ----
let t, admin, mgr, ali, obs, url, pid, comp;
const ok = r => { assert.ok(r.status < 300, JSON.stringify(r.data)); return r.data; };
const isErr = (r, status, error) => assert.deepEqual([r.status, r.data.error], [status, error], JSON.stringify(r.data));
before(async () => {
  t = await start();
  await t.addUser('root', { admin: true });
  const ids = {}; for (const u of ['mgr', 'ali', 'obs']) ids[u] = await t.addUser(u);
  admin = await t.signIn('root'); mgr = await t.signIn('mgr'); ali = await t.signIn('ali'); obs = await t.signIn('obs');
  pid = ok(await admin.post('/projects', { code: 'P1', name_ar: 'أ', name_en: 'A', manager_ids: [ids.mgr] })).id; url = '/projects/' + pid;
  ok(await mgr.post(url + '/members', { user_id: ids.ali, role: 'member' })); ok(await mgr.post(url + '/members', { user_id: ids.obs, role: 'observer' }));
  const g = ok(await mgr.post(url + '/groups', { name_ar: 'م', name_en: 'G' }));
  comp = ok(await mgr.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id }));
  ok(await admin.post('/calendar/holidays', { from: J(15), to: J(15), name_ar: 'ع', name_en: 'H' }));
});
after(() => t.stop());
const mk = async (s, d, ...before) => ok(await mgr.post(url + '/tasks', { title_ar: 'مهمة', title_en: 'Task', component_id: comp.id, planned_start: s && J(s), planned_due: d && J(d), depends_on: before.map(b => b.id) }));
const plan = async (c = mgr) => ok(await c.get(url + '/plan'));
const has = async (...xs) => { const { tasks } = await plan(); return xs.map(x => dates(tasks.find(z => z.id === x.id))); };
// what the page does: read the plan, compute, ask
const ask = async (x, to, { c = mgr, followers = true } = {}) => {
  const p = await plan(c), list = shiftTasks(p, makeCalendar(p), x.id, to, followers);
  return { task_id: x.id, version: p.tasks.find(z => z.id === x.id).version, ...to, followers, stamp: stampOf(list) };
};
const shift = async (x, to, o) => (o?.c ?? mgr).post(url + '/tasks/shift', await ask(x, to, o));
const undo = (r, c = mgr) => c.post(url + '/tasks/shift/undo', { tasks: r.undo });

test('the whole shift is saved at once, audited per task, and undone with the same rules', async () => {
  const a = await mk(6, 7), b = await mk(8, 9, a), c = await mk(null, 10, b);
  const r = ok(await shift(a, { planned_start: J(8), planned_due: J(9) }));
  assert.equal(r.changed, 3);
  assert.deepEqual(await has(a, b, c), [[8, 9], [10, 13], [null, 13]]);
  const rows = ok(await mgr.get(url + '/audit')).rows.slice(0, 3);
  assert.deepEqual(rows.map(z => [z.entity_id, z.action]), [c, b, a].map(z => [z.id, 'update']));
  assert.deepEqual([rows[0].old_value, rows[0].new_value], [{ planned_due: J(10) }, { planned_due: J(13) }]);
  assert.deepEqual(ok(await undo(r)), { changed: 3 });
  assert.deepEqual(await has(a, b, c), [[6, 7], [8, 9], [null, 10]]);
  isErr(await undo(r), 409, 'undo_changed');
  assert.deepEqual(ok(await shift(a, { planned_due: J(20) }, { followers: false })).changed, 1);
  assert.deepEqual(await has(a, b), [[6, 20], [8, 9]]);
});

test('an undo after someone changed one of the tasks restores nothing', async () => {
  const a = await mk(6, 7), b = await mk(8, 9, a), r = ok(await shift(a, { planned_due: J(8) }));
  const v = (await plan()).tasks.find(z => z.id === b.id).version;
  ok(await mgr.patch(`${url}/tasks/${b.id}`, { version: v, title_en: 'other' }));
  isErr(await undo(r), 409, 'undo_changed');
  assert.deepEqual(await has(a, b), [[6, 8], [9, 10]]);
  for (const tasks of [[], [[a.id, 1, J(6)]], [[a.id, 9, 'x', J(7)]], [[a.id, 9, null, J(7)], [a.id, 9, null, J(8)]], 'x', [5]]) isErr(await mgr.post(url + '/tasks/shift/undo', { tasks }), 400, 'invalid_field');
});

test('what the person saw is what happens, or nothing', async () => {
  const a = await mk(6, 7), b = await mk(8, 9, a), c = await mk(13, 14), body = await ask(a, { planned_due: J(8) });
  const send = () => mgr.post(url + '/tasks/shift', body), version = async x => (await plan()).tasks.find(z => z.id === x.id).version;
  ok(await mgr.patch(`${url}/tasks/${b.id}`, { version: await version(b), title_en: 'other' }));
  isErr(await send(), 409, 'plan_changed');                                                     // a follower in another version
  const fresh = await ask(a, { planned_due: J(13) });
  ok(await mgr.patch(`${url}/tasks/${c.id}`, { version: await version(c), depends_on: [a.id] }));
  isErr(await mgr.post(url + '/tasks/shift', fresh), 409, 'plan_changed');                      // one more follower
  const before = await ask(a, { planned_due: J(13) });
  ok(await admin.post('/calendar/holidays', { from: J(14), to: J(14), name_ar: 'ع', name_en: 'H' }));
  isErr(await mgr.post(url + '/tasks/shift', before), 409, 'plan_changed');                     // another calendar
  ok(await admin.del('/calendar/holidays/' + J(14)));
  ok(await mgr.patch(`${url}/tasks/${a.id}`, { version: await version(a), title_en: 'other' }));
  isErr(await mgr.post(url + '/tasks/shift', before), 409, 'changed_meanwhile');
  assert.deepEqual(await has(a, b, c), [[6, 7], [8, 9], [13, 14]]);

  const good = await ask(a, { planned_due: J(8) });
  for (const [extra, error] of [[{ followers: 1 }, 'invalid_field'], [{ planned_due: null }, 'invalid_field'], [{ planned_due: '2030-02-31' }, 'invalid_field'], [{ percent: 5 }, 'unknown_field'], [{ planned_due: undefined }, 'nothing_to_change'],
    [{ stamp: undefined }, 'field_required'], [{ planned_due: J(3) }, 'due_before_start']]) isErr(await mgr.post(url + '/tasks/shift', { ...good, ...extra }), 400, error);
  isErr(await shift(a, { planned_due: J(7) }), 400, 'nothing_to_change');
  isErr(await shift(b, { planned_start: '2099-12-30', planned_due: '2099-12-31' }).then(async r => { ok(r); return shift(a, { planned_due: '2099-12-31' }); }), 400, 'shift_too_far');
});

test('two shifts at once: one wins and the other changes nothing', async () => {
  for (let i = 0; i < 6; i++) {
    const a = await mk(6, 7), b = await mk(6, 7), c = await mk(8, 9, a, b), d = await mk(10, 10, c);
    const bodies = [await ask(a, { planned_due: J(8) }), await ask(b, { planned_due: J(9) })];
    const r = await Promise.all(bodies.map(x => mgr.post(url + '/tasks/shift', x)));
    assert.deepEqual(r.map(z => z.status).sort(), [200, 409], JSON.stringify(r.map(z => z.data)));
    const first = r[0].status === 200;
    assert.deepEqual(await has(a, b, c, d), first ? [[6, 8], [6, 7], [9, 10], [13, 13]] : [[6, 7], [6, 9], [10, 13], [14, 14]]);
  }
});

test('who may: people who edit the structure; not finished or archived tasks, not in an archived project', async () => {
  const a = await mk(6, 7), b = await mk(8, 9, a), body = await ask(a, { planned_due: J(8) });
  for (const c of [ali, obs]) { isErr(await c.post(url + '/tasks/shift', body), 403, 'forbidden'); isErr(await c.post(url + '/tasks/shift/undo', { tasks: [[a.id, 1, null, J(1)]] }), 403, 'forbidden'); }
  isErr(await mgr.post(url + '/tasks/shift', { ...body, task_id: 999999 }), 404, 'task_not_found');
  ok(await mgr.patch(`${url}/tasks/${b.id}`, { version: b.version, percent: 100 }));
  isErr(await shift(b, { planned_due: J(10) }), 409, 'shift_finished');
  ok(await mgr.post(`${url}/tasks/${b.id}/archive`));
  isErr(await mgr.post(url + '/tasks/shift', { ...body, task_id: b.id }), 409, 'item_archived');
  const now = await ask(a, { planned_due: J(8) });
  ok(await admin.patch(url, { status: 'archived' }));
  isErr(await mgr.post(url + '/tasks/shift', now), 409, 'project_archived');
  isErr(await mgr.post(url + '/tasks/shift/undo', { tasks: [[a.id, 1, null, J(1)]] }), 409, 'project_archived');
  ok(await admin.patch(url, { status: 'active' }));
  assert.deepEqual(await has(a), [[6, 7]]);
});

test('with approvals on, a shift by someone who may not approve becomes a request for every task', async () => {
  ok(await admin.patch('/permissions', { 'member:structure.edit': true, 'member:task.progress.any': true }));
  ok(await mgr.patch(url, { approval_required: true }));
  const a = await mk(6, 7), b = await mk(8, 9, a), r = await shift(a, { planned_start: J(7), planned_due: J(8) }, { c: ali });
  assert.deepEqual([r.status, r.data], [202, { changed: 0, pending: 2 }]);
  assert.deepEqual(await has(a, b), [[6, 7], [8, 9]]);
  const open = ok(await mgr.get(url + '/approvals')).open;
  assert.deepEqual(open.map(q => [q.task.id, ...q.changes.map(c => [c.field, c.before, c.after]).sort().reverse()]), [
    [a.id, ['planned_start', J(6), J(7)], ['planned_due', J(7), J(8)]], [b.id, ['planned_start', J(8), J(9)], ['planned_due', J(9), J(10)]]]);
  assert.deepEqual((await shift(a, { planned_start: J(7), planned_due: J(8) }, { c: ali })).data, { changed: 0, pending: 2 });
  ok(await mgr.post(url + '/approvals/approve', { requests: ok(await mgr.get(url + '/approvals')).open.map(q => ({ id: q.id, revision: q.revision })) }));
  assert.deepEqual(await has(a, b), [[7, 8], [9, 10]]);
  assert.equal(ok(await shift(a, { planned_due: J(9) })).changed, 2, 'whoever may approve changes at once');
  ok(await mgr.patch(url, { approval_required: false })); ok(await admin.patch('/permissions', { 'member:structure.edit': false, 'member:task.progress.any': false }));
});

test('500 followers in one request, and their undo', async () => {
  const root = await mk(6, 7);
  const ids = (await t.pool.query(`INSERT INTO tasks(project_id, component_id, title_ar, title_en, planned_start, planned_due) SELECT $1, $2, 'ت' || n, 'F' || n, '2030-01-08', '2030-01-09' FROM generate_series(1, 500) n RETURNING id`, [pid, comp.id])).rows.map(r => r.id);
  // five chains of a hundred
  await t.pool.query('INSERT INTO task_dependencies(project_id, task_id, depends_on_id) SELECT $1, x.t, x.d FROM jsonb_to_recordset($2) AS x(t int, d int)', [pid, JSON.stringify(ids.map((id, i) => ({ t: id, d: i < 5 ? root.id : ids[i - 5] })))]);
  const t0 = performance.now(), r = ok(await shift(root, { planned_due: J(8) }));
  console.log(`# 501 tasks: ${Math.round(performance.now() - t0)} ms`);
  assert.deepEqual([r.changed, r.undo.length], [501, 501]);
  const p = await plan();
  assert.equal(p.dependencies.filter(d => d.conflict && ids.includes(d.task_id)).length, 0);
  assert.deepEqual(ok(await undo(r)), { changed: 501 });
  assert.ok((await plan()).tasks.filter(z => ids.includes(z.id)).every(z => z.planned_start === J(8) && z.planned_due === J(9)));
  assert.ok(JSON.stringify({ tasks: r.undo }).length / 501 * 2000 < 95_000, 'an undo of the largest shift fits into a request');
  assert.equal(addDays(J(8), 1), J(9));
});
