// Board moves, dependencies and effort.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, today, datesConflict, mgr, ali, aliId, url, comp;
before(async () => {
  t = await start();
  ({ today } = await import('../src/services/calendar.js'));
  ({ datesConflict } = await import('../src/services/plan.js'));
  await t.addUser('root', { admin: true });
  const mgrId = await t.addUser('mgr'); aliId = await t.addUser('ali');
  const admin = await t.signIn('root'); mgr = await t.signIn('mgr'); ali = await t.signIn('ali');
  url = '/projects/' + (await admin.post('/projects', { code: 'p1', name_ar: 'أ', name_en: 'A', manager_ids: [mgrId] })).data.id;
  await mgr.post(url + '/members', { user_id: aliId, role: 'member' });
  const g = (await mgr.post(url + '/groups', { name_ar: 'م', name_en: 'G' })).data;
  comp = (await mgr.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id })).data;
});
after(() => t.stop());
const mk = async (extra = {}) => { const r = await mgr.post(url + '/tasks', { title_ar: 'مهمة', title_en: 'Task', component_id: comp.id, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
const move = (c, x, stage, extra = {}) => c.post(`${url}/tasks/${x.id}/move`, { stage, version: x.version, ...extra });
const patch = (c, x, body) => c.patch(`${url}/tasks/${x.id}`, { version: x.version, ...body });
const plan = async () => (await mgr.get(url + '/plan')).data;
const inPlan = async x => (await plan()).tasks.find(z => z.id === x.id);

test('the column follows from the task, and a move changes just what the column means', async () => {
  let x = await mk({ assignee_id: aliId });
  assert.equal((await inPlan(x)).stage, 'todo');
  x = (await move(ali, x, 'doing')).data;
  assert.deepEqual([x.percent, x.actual_start], [0, today()]);
  assert.equal((await inPlan(x)).stage, 'doing');
  x = (await move(ali, x, 'review')).data;
  assert.deepEqual([x.percent, x.review_status, x.actual_done], [100, 'in_review', today()]);
  assert.equal((await move(ali, x, 'done')).status, 403);
  x = (await patch(ali, x, { test_status: 'passed' })).data;
  x = (await move(mgr, x, 'done')).data;
  assert.equal(x.review_status, 'approved');
  assert.equal((await move(ali, x, 'review')).status, 403);
  assert.equal((await move(ali, x, 'todo')).status, 403);
  // finished work is reopened with a percentage, not a guess
  assert.equal((await move(mgr, x, 'doing')).data.error, 'percent_required');
  assert.equal((await move(mgr, x, 'doing', { percent: 100 })).status, 400);
  x = (await move(mgr, x, 'doing', { percent: 80 })).data;
  assert.deepEqual([x.percent, x.test_status, x.review_status, x.actual_done], [80, 'retest', 'changes_requested', null]);
  x = (await move(ali, x, 'todo')).data;
  assert.deepEqual([x.percent, x.actual_start, x.review_status], [0, null, 'not_reviewed']);
  assert.equal((await inPlan(x)).stage, 'todo');
});

test('moves: only one\'s own tasks, never over a newer version, no audit row when nothing changes', async () => {
  const x = await mk();
  assert.equal((await move(ali, x, 'doing')).data.reason, 'not_assigned');
  const r = await Promise.all([move(mgr, x, 'doing'), move(mgr, x, 'review')]);
  assert.deepEqual(r.map(z => z.status).sort(), [200, 409]);
  const y = r.find(z => z.status === 200).data, n = (await mgr.get(url + '/audit')).data.rows[0].seq;
  assert.equal((await move(mgr, y, y.percent === 100 ? 'review' : 'doing')).data.version, y.version);
  assert.equal((await mgr.get(url + '/audit')).data.rows[0].seq, n);
});

test('columns of the project: add, rename, reorder, remove; a card stays where it was put while its stage fits', async () => {
  const put = async (columns, revision) => mgr.put(url + '/board/columns', { columns, revision: revision ?? (await plan()).columns_revision });
  const strip = ({ key, ...c }) => (c.id ? c : { stage: c.stage, name_ar: c.name_ar, name_en: c.name_en });
  const toCol = (c, x, column, extra = {}) => c.post(`${url}/tasks/${x.id}/move`, { column, version: x.version, ...extra });
  const std = (await plan()).columns;
  assert.deepEqual(std.map(c => [c.key, c.stage]), [['todo', 'todo'], ['doing', 'doing'], ['review', 'review'], ['done', 'done']]);
  let x = await mk({ assignee_id: aliId });
  x = (await move(ali, x, 'doing')).data;
  assert.equal((await put(std.slice(1).map(strip))).data.error, 'column_stage_missing');
  assert.equal((await put([...std.map(strip), { stage: 'nope', name_ar: 'x' }])).status, 400);
  assert.equal((await put([...std.map(strip), { stage: 'doing', name_ar: ' ' }])).status, 400);
  assert.equal((await ali.put(url + '/board/columns', { columns: null, revision: 'x' })).status, 403);
  const rev = (await plan()).columns_revision, next = [...std.slice(0, 2).map(strip), { stage: 'doing', name_ar: 'اختبار', name_en: 'Testing' }, ...std.slice(2).map(strip), { stage: 'done', name_ar: 'منشورة' }];
  assert.equal((await put(next, rev)).status, 200);
  assert.equal((await put(next, rev)).data.error, 'columns_changed');
  let cols = (await plan()).columns;
  const testing = cols[2], doing = cols[1], done = cols[4], live = cols[5];
  assert.deepEqual([testing.name_en, live.name_en, cols.length], ['Testing', '', 6]);
  assert.equal((await inPlan(x)).column, doing.id);
  // the same stage: only the place changes, and moving it there again is no change
  const y = (await toCol(ali, x, testing.id)).data;
  assert.deepEqual([y.percent, y.version, (await inPlan(x)).column], [x.percent, x.version + 1, testing.id]);
  assert.deepEqual([(await mgr.get(url + '/audit')).data.rows[0].old_value, (await mgr.get(url + '/audit')).data.rows[0].new_value], [{ board_column: 'قيد التنفيذ' }, { board_column: 'اختبار' }]);
  assert.equal((await toCol(ali, y, testing.id)).data.version, y.version);
  // progress made elsewhere moves the card to its new stage
  x = (await patch(ali, y, { percent: 100, review_status: 'in_review' })).data;
  assert.equal((await inPlan(x)).column, cols[3].id);
  assert.equal((await toCol(ali, x, live.id)).status, 403);
  x = (await toCol(mgr, x, live.id)).data;
  assert.deepEqual([x.review_status, (await inPlan(x)).column], ['approved', live.id]);
  assert.equal((await toCol(ali, x, done.id)).status, 403, 'approved work stays where the approver put it');
  assert.equal((await toCol(mgr, x, testing.id)).data.error, 'percent_required');
  x = (await toCol(mgr, x, testing.id, { percent: 70 })).data;
  assert.equal((await mgr.post(`${url}/tasks/${x.id}/move`, { version: x.version })).status, 400);
  // rename and reorder keep the cards; the stage of a column is fixed; a removed column gives its cards to the first of the stage
  const order = [testing, ...cols.filter(c => c !== testing && c !== live)].map(strip);
  assert.equal((await put(order.map(c => (c.id === testing.id ? { ...c, stage: 'review' } : c)))).status, 400);
  order[0].name_ar = 'فحص';
  assert.equal((await put(order)).status, 200);
  cols = (await plan()).columns;
  assert.deepEqual([cols[0].id, cols[0].name_ar, (await inPlan(x)).column], [testing.id, 'فحص', testing.id]);
  assert.equal((await put(order.slice(1))).status, 200);
  assert.equal((await inPlan(x)).column, doing.id);
  assert.equal((await toCol(mgr, x, testing.id)).data.error, 'column_not_found');
  assert.equal((await put(null)).status, 200);
  assert.deepEqual([(await plan()).columns, (await inPlan(x)).column], [std, 'doing']);
  const row = (await mgr.get(url + '/audit')).data.rows[0];
  assert.deepEqual([row.entity, row.new_value.columns.length], ['board', 4]);
});

test('columns: removing one while cards move into it never fails with a server error', async () => {
  for (let i = 0; i < 6; i++) {
    const d = await plan(), base = d.columns.map(({ key, id, ...c }) => c);
    await mgr.put(url + '/board/columns', { columns: [...base, { stage: 'todo', name_ar: 'مؤقت' }], revision: d.columns_revision });
    const e = await plan(), extra = e.columns.at(-1), xs = await Promise.all([1, 2, 3, 4].map(() => mk()));
    const r = await Promise.all([...xs.map(x => mgr.post(`${url}/tasks/${x.id}/move`, { column: extra.id, version: x.version })),
      mgr.put(url + '/board/columns', { columns: null, revision: e.columns_revision })]);
    assert.ok(r.slice(0, 4).every(z => [200, 404].includes(z.status)) && r[4].status === 200, JSON.stringify(r.map(z => z.status)));
    assert.ok((await plan()).tasks.every(z => ['todo', 'doing', 'review', 'done'].includes(z.column)));
  }
});

test('dependencies: no circles, also when two are added at once; saved together with the edit or not at all', async () => {
  const a = await mk(), b = await mk({ depends_on: [a.id] }), c = await mk({ depends_on: [b.id] });
  assert.equal((await patch(mgr, a, { depends_on: [a.id] })).data.error, 'dependency_circle');
  assert.equal((await patch(mgr, a, { depends_on: [c.id], title_en: 'changed' })).data.error, 'dependency_circle');
  assert.equal((await inPlan(a)).title_en, 'Task');
  for (let i = 0; i < 8; i++) {
    const [d, e] = [await mk(), await mk()];
    const r = await Promise.all([patch(mgr, d, { depends_on: [e.id], sort: 1 }), patch(mgr, e, { depends_on: [d.id], sort: 1 })]);
    assert.deepEqual(r.map(z => z.status).sort(), [200, 409]);
  }
  assert.equal((await patch(mgr, a, { depends_on: [999999] })).status, 404);
  assert.deepEqual((await inPlan(c)).depends_on.map(z => z.id), [b.id]);
  const row = (await mgr.get(url + '/tasks?limit=200')).data.tasks.find(z => z.id === c.id);
  assert.deepEqual(row.depends_on, [{ id: b.id, title_ar: 'مهمة', title_en: 'Task' }]);

  // an archived task is not waited for, and its dependency survives an edit made while it is hidden
  assert.equal((await inPlan(c)).waiting, 1);
  await mgr.post(`${url}/tasks/${b.id}/archive`);
  assert.equal((await inPlan(c)).waiting, 0);
  assert.equal((await patch(mgr, c, { depends_on: [a.id] })).status, 200);
  await mgr.post(`${url}/tasks/${b.id}/restore`);
  assert.deepEqual((await inPlan(c)).depends_on.map(z => z.id).sort(), [a.id, b.id].sort());
  // also a change of nothing but dependencies counts as a new version
  assert.equal((await patch(mgr, c, { depends_on: [] })).data.error, 'changed_meanwhile');
  assert.equal((await patch(mgr, await inPlan(c), { depends_on: [] })).status, 200);
  assert.deepEqual((await mgr.get(url + '/audit')).data.rows[0].new_value, { depends_on: [] });
  assert.deepEqual((await inPlan(c)).depends_on, []);
});

test('dates that contradict a dependency are reported until one side is finished', async () => {
  const a = await mk({ planned_due: '2030-03-10' }), b = await mk({ planned_start: '2030-03-10', planned_due: '2030-03-20', depends_on: [a.id] });
  const dep = async () => (await plan()).dependencies.find(d => d.task_id === b.id).conflict;
  assert.equal(await dep(), true);
  await patch(mgr, a, { percent: 100 });
  assert.equal(await dep(), false);
  assert.equal((await inPlan(b)).waiting, 0);
  const f = (s, d, due) => datesConflict({ percent: 0, planned_start: s, planned_due: d }, { percent: 0, planned_due: due });
  assert.deepEqual([f('2030-03-11', '2030-03-20', '2030-03-10'), f(null, '2030-03-09', '2030-03-10'), f(null, '2030-03-10', '2030-03-10'), f(null, null, '2030-03-10'), f('2030-01-01', null, null)],
    [false, true, false, false, false]);
});

test('effort: totals, what is left, and how many estimates are missing', async () => {
  const before = (await mgr.get(url + '/schedule')).data.effort;
  const x = await mk({ effort_hours: 10 }); await mk({ effort_hours: 5.5 }); await mk();
  await patch(mgr, x, { percent: 40 });
  const e = (await mgr.get(url + '/schedule')).data.effort;
  assert.deepEqual([e.total, e.left, e.missing - before.missing], [15.5, 11.5, 1]);
  assert.equal((await patch(mgr, await mk(), { effort_hours: -1 })).status, 400);
});
