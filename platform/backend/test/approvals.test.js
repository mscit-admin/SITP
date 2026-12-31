// Changes that wait for approval: who asks, who decides, and what happens when the task, the people or the rules changed meanwhile.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { start } from './helper.js';

let t, live, forgetSettings, url, pid, comp, comp2, admin, sql;
const c = {}, id = {};
const ok = r => { assert.ok(r.status < 300, JSON.stringify(r.data)); return r.data; };
const isErr = (r, status, error) => assert.deepEqual([r.status, r.data.error], [status, error], JSON.stringify(r.data));
before(async () => {
  t = await start();
  sql = (q, p) => t.pool.query(q, p).then(r => r.rows);
  live = await import('../src/services/live.js');
  ({ forgetSettings } = await import('../src/services/settings.js'));
  id.root = await t.addUser('root', { admin: true });
  for (const u of ['mgr', 'mgr2', 'ali', 'sami', 'obs', 'client1', 'stranger']) id[u] = await t.addUser(u);
  for (const u of Object.keys(id)) c[u] = await t.signIn(u);
  admin = c.root;
  pid = ok(await admin.post('/projects', { code: 'ERP', name_ar: 'أ', name_en: 'A', manager_ids: [id.mgr, id.mgr2] })).id;
  url = '/projects/' + pid;
  for (const [u, role] of [['ali', 'member'], ['sami', 'member'], ['obs', 'observer'], ['client1', 'client']]) ok(await admin.post(url + '/members', { user_id: id[u], role }));
  const g = ok(await c.mgr.post(url + '/groups', { name_ar: 'م', name_en: 'G' }));
  comp = ok(await c.mgr.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id }));
  comp2 = ok(await c.mgr.post(url + '/components', { name_ar: 'ك٢', name_en: 'C2', group_id: g.id }));
  ok(await admin.post('/projects', { code: 'OTH', name_ar: 'ب', name_en: 'B', manager_ids: [id.stranger] }));
});
after(() => { live.closeStreams(); return t.stop(); });

const cells = async set => ok(await admin.patch('/permissions', set));
const turn = on => c.mgr.patch(url, { approval_required: on });
beforeEach(async () => {
  await sql('DELETE FROM notifications'); await sql('DELETE FROM change_requests'); await sql('DELETE FROM app_settings');
  forgetSettings();
  ok(await turn(true));
});

const mk = async (extra = {}) => ok(await c.mgr.post(url + '/tasks', { title_ar: 'مهمة', title_en: 'Task', component_id: comp.id, assignee_id: id.ali, ...extra }));
const at = x => `${url}/tasks/${x.id}`;
const now = async (x, who = 'mgr') => (await c[who].get(`${url}/tasks/number/${x.number}`)).data.task;
const edit = async (who, x, body) => c[who].patch(at(x), { version: (await now(x)).version, ...body });
const page = async who => ok(await c[who].get(url + '/approvals'));
const find = async (x, who = 'mgr') => (await page(who)).open.find(q => q.task.id === x.id);
const decide = async (who, x, how, body = {}) => { const q = await find(x); return c[who].post(`${url}/approvals/${q.id}/${how}`, { revision: q.revision, ...body }); };
const said = q => Object.fromEntries(q.changes.map(k => [k.field, [k.before, k.after]]));
const news = async who => (await c[who].get('/me/notifications')).data.rows.filter(n => n.kind.startsWith('request') || n.kind === 'change').map(n => [n.kind, n.number, n.actor]);
const trail = async n => (await sql('SELECT username, action, entity, old_value, new_value FROM audit_log ORDER BY seq DESC LIMIT $1', [n])).reverse();

test('off: everything applies at once, as before; the switch belongs to project.manage and is audited', async () => {
  ok(await turn(false));
  const x = await mk(), r = await edit('ali', x, { percent: 30 });
  assert.deepEqual([r.status, r.data.percent, 'pending' in r.data], [200, 30, false]);
  assert.deepEqual([(await page('mgr')).open.length, 'pending' in await now(x)], [0, false]);
  isErr(await c.ali.patch(url, { approval_required: true }), 403, 'forbidden');
  isErr(await c.mgr.patch(url, { approval_required: 'yes' }), 400, 'invalid_field');
  ok(await turn(true));
  assert.deepEqual((await trail(1))[0], { username: 'mgr', action: 'update', entity: 'project', old_value: { approval_required: false }, new_value: { approval_required: true } });
});

test('on: a member asks, nothing changes until a manager approves; then it is the change of the member', async () => {
  const x = await mk();
  const r = await edit('ali', x, { percent: 40, test_status: 'failed' });
  assert.equal(r.status, 202);
  assert.ok(r.data.pending.id);
  let task = await now(x);
  assert.deepEqual([task.percent, task.test_status, task.version, task.actual_start], [0, 'not_tested', 1, null]);
  assert.deepEqual(said(task.pending[0]), { percent: [0, 40], test_status: ['not_tested', 'failed'] });
  assert.equal(task.pending[0].requester, 'ali name');
  const asked = (await trail(1))[0];
  assert.deepEqual([asked.username, asked.action, asked.entity, asked.new_value.percent, asked.new_value.board_column], ['ali', 'request', 'task_request', 40, undefined]);
  // the marks are for the requester and the approvers only, on every page
  for (const [who, sees] of [['ali', 1], ['mgr', 1], ['root', 1], ['sami', 0], ['obs', 0]]) {
    for (const [path, pick] of [['/tasks?limit=200', d => d.tasks], ['/plan', d => d.tasks]]) {
      const row = pick(ok(await c[who].get(url + path))).find(y => y.id === x.id);
      assert.equal(row.pending?.length ?? 0, sees, who + path);
    }
  }
  assert.deepEqual([(await c.mgr.get(url + '/approvals/count')).data.open, (await c.ali.get(url + '/approvals/count')).data.open, (await c.sami.get(url + '/approvals/count')).data.open], [1, 1, 0]);

  await c.obs.put(at(x) + '/watch', {});
  await sql('DELETE FROM notifications');
  ok(await decide('mgr', x, 'approve'));
  task = await now(x);
  assert.deepEqual([task.percent, task.test_status, task.version, !!task.actual_start, 'pending' in task], [40, 'failed', 2, true, false]);
  const rows = await trail(2);
  assert.deepEqual(rows.map(a => [a.username, a.action, a.entity]), [['mgr', 'update', 'task'], ['mgr', 'approve', 'task_request']]);
  assert.deepEqual([rows[0].new_value.percent, rows[1].new_value], [40, { requested_by: 'ali' }]);
  // followers hear of a change by ali; the approver, who follows it too, does not
  assert.deepEqual(await news('obs'), [['change', x.number, 'ali name']]);
  assert.deepEqual(await news('mgr'), []);
  assert.deepEqual(await news('ali'), [['request_approved', x.number, 'mgr name']]);
  const h = (await page('ali')).decided[0];
  assert.deepEqual([h.status, h.decided_by, said(h).percent], ['approved', 'mgr name', [0, 40]]);
});

test('managers and administrators apply directly; notes, files, checklist and following stay direct', async () => {
  const x = await mk();
  assert.equal((await edit('mgr', x, { percent: 10 })).status, 200);
  assert.equal((await edit('root', x, { percent: 20 })).status, 200);
  assert.equal((await c.ali.post(at(x) + '/notes', { text: 'ملاحظة' })).status, 201);
  assert.equal((await c.ali.post(at(x) + '/checklist', { text: 'بند' })).status, 201);
  assert.equal((await c.ali.del(at(x) + '/watch')).status, 200);
  assert.equal((await page('mgr')).open.length, 0);
});

test('what the rules refuse is refused at once, not asked for', async () => {
  const x = await mk(), y = await mk({ assignee_id: id.sami });
  isErr(await edit('ali', x, { test_status: 'passed' }), 400, 'passed_requires_100');
  isErr(await edit('ali', y, { percent: 5 }), 403, 'forbidden');
  isErr(await edit('ali', x, { title_en: 'x' }), 403, 'forbidden');
  isErr(await edit('ali', x, { review_status: 'approved' }), 403, 'forbidden');
  isErr(await c.ali.patch(at(x), { percent: 5, version: 99 }), 409, 'changed_meanwhile');
  isErr(await c.ali.post(at(x) + '/move', { stage: 'done', version: 1 }), 403, 'forbidden');
  isErr(await c.obs.patch(at(x), { percent: 5, version: 1 }), 403, 'forbidden');
  await cells({ 'member:task.progress.any': true, 'member:structure.edit': true });
  isErr(await edit('ali', x, { planned_start: '2030-02-01', planned_due: '2030-01-01' }), 400, 'due_before_start');
  isErr(await edit('ali', x, { assignee_id: id.obs }), 409, 'assignee_not_member');
  isErr(await edit('ali', x, { labels: [999999] }), 404, 'label_not_found');
  isErr(await edit('ali', x, { depends_on: [x.id] }), 409, 'dependency_circle');
  assert.equal((await page('mgr')).open.length, 0);
  assert.deepEqual(await news('mgr'), []);
  // nothing new asked for: no request
  const same = await edit('ali', x, { percent: 0 });
  assert.deepEqual([same.status, same.data.percent], [200, 0]);
  ok(await c.mgr.post(at(x) + '/archive'));
  isErr(await edit('ali', x, { percent: 5 }), 409, 'item_archived');
});

test('one request per person and task: a further change joins it, on the values the person sees', async () => {
  const x = await mk();
  assert.equal((await edit('ali', x, { percent: 100 })).status, 202);
  const first = await find(x);
  // possible only together with the first
  assert.equal((await edit('ali', x, { test_status: 'passed' })).status, 202);
  let q = await find(x);
  assert.deepEqual([q.id, q.revision, said(q)], [first.id, 2, { percent: [0, 100], test_status: ['not_tested', 'passed'] }]);
  isErr(await edit('ali', x, { percent: 50 }), 400, 'passed_requires_100');
  // the approver looked at the first version
  isErr(await c.mgr.post(`${url}/approvals/${q.id}/approve`, { revision: 1 }), 409, 'request_changed');
  isErr(await c.mgr.post(`${url}/approvals/${q.id}/reject`, { revision: 1 }), 409, 'request_changed');
  assert.equal((await now(x)).percent, 0);
  // one unread row for the approvers, a new one once it was read
  assert.deepEqual(await news('mgr'), [['request_asked', x.number, 'ali name']]);
  await c.mgr.post('/me/notifications/read', { up_to: 2147483647 });
  ok(await edit('ali', x, { review_status: 'in_review' }));
  assert.equal((await c.mgr.get('/me/notifications/count')).data.unread, 1);
  // at the same moment: still one
  const y = await mk();
  const both = await Promise.all([c.ali.patch(at(y), { percent: 10, version: 1 }), c.ali.patch(at(y), { test_status: 'failed', version: 1 })]);
  assert.deepEqual(both.map(r => r.status), [202, 202]);
  assert.deepEqual(said(await find(y)), { percent: [0, 10], test_status: ['not_tested', 'failed'] });
  // two people: two requests
  await cells({ 'member:task.progress.any': true });
  assert.equal((await edit('sami', y, { percent: 20 })).status, 202);
  assert.equal((await now(y)).pending.length, 2);
  assert.equal((await now(y, 'sami')).pending.length, 1, 'only their own');
});

test('the board: a move waits, says the columns, and replaces an earlier one', async () => {
  const x = await mk(), move = (who, body) => c[who].post(at(x) + '/move', { version: 1, ...body });
  assert.equal((await move('ali', { stage: 'doing' })).status, 202);
  assert.deepEqual(said(await find(x)).board_column.map(k => k.name_en), ['Not started', 'In progress']);
  assert.equal((await move('ali', { stage: 'review' })).status, 202);
  let q = await find(x);
  assert.deepEqual(said(q).board_column.map(k => k.name_en), ['Not started', 'For review']);
  assert.deepEqual([said(q).percent, said(q).review_status, 'actual_start' in said(q)], [[0, 100], ['not_reviewed', 'in_review'], false]);
  await c.obs.put(at(x) + '/watch', {});
  ok(await decide('mgr', x, 'approve'));
  const task = await now(x);
  assert.deepEqual([task.percent, task.review_status, !!task.actual_done], [100, 'in_review', true]);
  assert.deepEqual((await c.obs.get('/me/notifications')).data.rows[0].fields.includes('board_column'), true);

  // own columns: the place is part of the request; a removed column can no longer be reached
  const plan = ok(await c.mgr.get(url + '/plan')), col = (stage, name) => ({ stage, name_ar: name, name_en: name });
  ok(await c.mgr.put(url + '/board/columns', { revision: plan.columns_revision, columns: [col('todo', 'A'), col('todo', 'B'), col('doing', 'C'), col('review', 'D'), col('done', 'E')] }));
  const p2 = ok(await c.mgr.get(url + '/plan')), B = p2.columns[1], y = await mk(), z = await mk();
  for (const w of [y, z]) assert.equal((await c.ali.post(at(w) + '/move', { version: 1, column: B.id })).status, 202);
  assert.deepEqual(said(await find(y)), { board_column: [{ name_ar: 'A', name_en: 'A' }, { name_ar: 'B', name_en: 'B' }] });
  ok(await decide('mgr', y, 'approve'));
  assert.equal(ok(await c.mgr.get(url + '/plan')).tasks.find(w => w.id === y.id).column, B.id);
  assert.deepEqual((await trail(2))[0].new_value, { board_column: 'B' });
  ok(await c.mgr.put(url + '/board/columns', { revision: p2.columns_revision, columns: null }));
  const r = await decide('mgr', z, 'approve');
  assert.deepEqual([r.status, r.data.error, r.data.reason], [409, 'request_refused', 'column_not_found']);
  isErr(await c.ali.patch(at(z), { percent: 5, version: 1 }), 409, 'request_stuck');
  ok(await c.ali.del(`${url}/approvals/${(await find(z)).id}`));
  assert.equal((await c.ali.patch(at(z), { percent: 5, version: 1 })).status, 202);
});

test('many tasks at once, and every kind of field: dates, people, component, labels, dependencies', async () => {
  await cells({ 'member:task.progress.any': true, 'member:structure.edit': true });
  const x = await mk(), y = await mk(), z = await mk({ assignee_id: id.sami });
  const l1 = ok(await c.mgr.post(url + '/labels', { name: 'l1' + x.id })), l2 = ok(await c.mgr.post(url + '/labels', { name: 'l2' + x.id }));
  ok(await edit('mgr', x, { labels: [l1.id] }));
  const r = await c.ali.post(url + '/tasks/plan', { task_ids: [x.id, y.id, z.id], assignee_id: id.ali, planned_due: '2030-01-01', add_label: l2.id });
  assert.deepEqual([r.status, r.data], [202, { changed: 0, pending: 3 }]);
  assert.deepEqual(said(await find(x)).labels.map(v => v.map(l => l.name)), [[l1.name], [l1.name, l2.name]]);
  assert.deepEqual(said(await find(z)).assignee_id, [{ name: 'sami name' }, { name: 'ali name' }]);
  assert.deepEqual((await c.ali.post(url + '/tasks/plan', { task_ids: [y.id], assignee_id: id.ali })).data, { changed: 0, pending: 0 }, 'they have it already');
  // the form sends every field; only what differs is asked for
  const task = await now(y);
  assert.equal((await edit('ali', y, { title_ar: task.title_ar, title_en: 'New', component_id: comp2.id, planned_due: null, depends_on: [x.id], labels: [] })).status, 202);
  const q = await find(y);
  assert.deepEqual(Object.keys(said(q)).sort(), ['component_id', 'depends_on', 'labels', 'planned_due', 'title_en']);
  assert.deepEqual([said(q).component_id[1].name_en, said(q).depends_on[1][0].number, said(q).planned_due], ['C2', x.number, [null, '2030-01-01']]);
  assert.equal((await now(y)).depends_on.length, 0);
  // several approved at once, each with its own result
  ok(await edit('mgr', z, { planned_due: '2029-01-01' }));
  const list = (await page('mgr')).open.map(w => ({ id: w.id, revision: w.revision }));
  const res = ok(await c.mgr.post(url + '/approvals/approve', { requests: [...list, { id: 999999, revision: 1 }] })).results;
  const of = w => res.find(i => i.id === w)?.error ?? 'ok';
  assert.deepEqual([of(q.id), of(999999), res.filter(i => i.ok).length], ['ok', 'request_not_found', 2]);
  assert.deepEqual(res.filter(i => i.error).map(i => i.error).sort(), ['request_not_found', 'request_outdated']);
  const done = await now(y);
  assert.deepEqual([done.title_en, done.component_id, done.planned_due, done.depends_on[0].id, done.labels[0].name], ['New', comp2.id, '2030-01-01', x.id, l2.name]);
  assert.equal((await now(z)).planned_due, '2029-01-01');
  isErr(await c.mgr.post(url + '/approvals/approve', { requests: [] }), 400, 'invalid_field');
  isErr(await c.ali.post(url + '/approvals/approve', { requests: list }), 403, 'forbidden');
});

test('the task changed since: other fields do not matter, a requested one is shown and has to be confirmed', async () => {
  const x = await mk();
  ok(await edit('ali', x, { percent: 40 }));
  ok(await edit('mgr', x, { priority: 'high' }));
  assert.equal((await find(x)).changes[0].now, undefined);
  ok(await edit('mgr', x, { percent: 25 }));
  assert.equal((await find(x)).changes[0].now, 25);
  let r = await decide('mgr', x, 'approve');
  isErr(r, 409, 'request_outdated');
  assert.deepEqual(r.data.changes, [{ field: 'percent', before: 0, after: 40, now: 25 }]);
  assert.equal((await now(x)).percent, 25);
  // confirmed, but it changed once more
  ok(await edit('mgr', x, { percent: 30 }));
  r = await decide('mgr', x, 'approve', { seen: r.data.seen });
  isErr(r, 409, 'request_outdated');
  ok(await decide('mgr', x, 'approve', { seen: r.data.seen }));
  assert.equal((await now(x)).percent, 40);
  // someone made the same change already: nothing is left to do, and nothing in the way
  const y = await mk();
  ok(await edit('ali', y, { percent: 60 })); ok(await edit('mgr', y, { percent: 60 }));
  const { version } = await now(y);
  ok(await decide('mgr', y, 'approve'));
  assert.equal((await now(y)).version, version);
  // a rule stands in the way now
  const z = await mk();
  ok(await edit('mgr', z, { percent: 100 })); ok(await edit('ali', z, { test_status: 'passed' })); ok(await edit('mgr', z, { percent: 90 }));
  r = await decide('mgr', z, 'approve');
  assert.deepEqual([r.status, r.data.error, r.data.reason], [409, 'request_refused', 'passed_requires_100']);
  assert.deepEqual([(await now(z)).test_status, (await find(z)).status], ['not_tested', 'open']);
});

test('the dates of the work are those of the request, not of the approval', async () => {
  const x = await mk();
  ok(await edit('ali', x, { percent: 100 }));
  await sql(`UPDATE change_requests SET day = day - 3 WHERE task_id = $1`, [x.id]);
  ok(await decide('mgr', x, 'approve'));
  const [{ d }] = await sql('SELECT (current_date - actual_done)::int AS d FROM tasks WHERE id = $1', [x.id]);
  assert.ok(Math.abs(d - 3) <= 1, String(d));
});

test('rejecting tells the requester why; two decisions at the same moment: one counts', async () => {
  const x = await mk();
  ok(await edit('ali', x, { percent: 40 }));
  ok(await decide('mgr', x, 'reject', { reason: 'ينقصه الاختبار' }));
  assert.equal((await now(x)).percent, 0);
  const n = (await c.ali.get('/me/notifications')).data.rows[0];
  assert.deepEqual([n.kind, n.reason, n.actor, n.number], ['request_rejected', 'ينقصه الاختبار', 'mgr name', x.number]);
  assert.deepEqual((await trail(1))[0].new_value, { requested_by: 'ali', reason: 'ينقصه الاختبار' });
  assert.equal((await page('ali')).decided[0].reason, 'ينقصه الاختبار');
  assert.deepEqual([(await page('ali')).decided.length, (await page('sami')).decided.length], [1, 0]);

  for (let i = 0; i < 5; i++) {
    const y = await mk();
    ok(await edit('ali', y, { percent: 40 }));
    const q = await find(y), u = `${url}/approvals/${q.id}`;
    const rs = await Promise.all([c.mgr.post(u + '/approve', { revision: 1 }), c.mgr2.post(u + (i % 2 ? '/reject' : '/approve'), { revision: 1 }), c.ali.del(u)]);
    assert.deepEqual(rs.map(r => r.status).sort(), [200, 409, 409], JSON.stringify(rs.map(r => r.data)));
    for (const r of rs.filter(w => w.status === 409)) assert.equal(r.data.error, 'request_decided');
    assert.deepEqual([(await now(y)).percent, (await now(y)).version], rs[0].status === 200 || (rs[1].status === 200 && !(i % 2)) ? [40, 2] : [0, 1]);
  }
});

test('withdrawing: only the requester, and it leaves the approvers', async () => {
  const x = await mk();
  ok(await edit('ali', x, { percent: 40 }));
  const u = `${url}/approvals/${(await find(x)).id}`;
  isErr(await c.sami.del(u), 404, 'request_not_found');
  isErr(await c.mgr.del(u), 404, 'request_not_found');
  assert.equal((await c.mgr.get('/me/notifications/count')).data.unread, 1);
  ok(await c.ali.del(u));
  isErr(await c.ali.del(u), 409, 'request_decided');
  assert.deepEqual([(await c.mgr.get('/me/notifications/count')).data.unread, (await page('mgr')).open.length, (await page('mgr')).decided.length], [0, 0, 0]);
  assert.deepEqual((({ username, action, entity }) => [username, action, entity])((await trail(1))[0]), ['ali', 'withdraw', 'task_request']);
  assert.equal((await edit('ali', x, { percent: 50 })).status, 202, 'and may ask again');
});

test('a requester who left, lost the right or the task: only rejecting is left', async () => {
  const uid = await t.addUser('omar'), omar = await t.signIn('omar');
  c.omar = omar;
  ok(await admin.post(url + '/members', { user_id: uid, role: 'member' }));
  const x = await mk({ assignee_id: uid }), y = await mk({ assignee_id: uid }), z = await mk({ assignee_id: uid });
  for (const w of [x, y, z]) assert.equal((await edit('omar', w, { percent: 40 })).status, 202);
  ok(await edit('mgr', x, { assignee_id: id.sami }));
  assert.equal((await find(x)).lost, true);
  isErr(await decide('mgr', x, 'approve'), 409, 'requester_lost_right');
  assert.equal((await find(y)).lost, false);
  ok(await admin.del(`${url}/members/${uid}`));
  assert.equal((await find(y)).lost, true);
  isErr(await decide('mgr', y, 'approve'), 409, 'requester_lost_right');
  ok(await decide('mgr', y, 'reject'));
  assert.deepEqual([(await now(y)).percent, (await omar.get('/me/notifications')).data.rows.length], [0, 0], 'nothing of a project that is no longer theirs');
  ok(await admin.post(url + '/members', { user_id: uid, role: 'member' }));
  ok(await edit('mgr', z, { assignee_id: uid }));
  assert.equal((await find(z)).lost, false, 'back again');
  await sql('UPDATE users SET is_active = false WHERE id = $1', [uid]);
  isErr(await decide('mgr', z, 'approve'), 409, 'requester_lost_right');
});

test('archived: the request waits; of a task it can be rejected or withdrawn, in a project nothing moves', async () => {
  const x = await mk(), y = await mk();
  for (const w of [x, y]) ok(await edit('ali', w, { percent: 40 }));
  ok(await c.mgr.post(at(x) + '/archive')); ok(await c.mgr.post(at(y) + '/archive'));
  const r = await decide('mgr', x, 'approve');
  assert.deepEqual([r.data.error, r.data.reason], ['request_refused', 'item_archived']);
  ok(await decide('mgr', y, 'reject'));
  assert.equal((await news('mgr')).length, 0, 'nothing to do about it now');
  ok(await c.mgr.post(at(x) + '/restore'));
  assert.equal((await news('mgr')).length, 1);
  ok(await c.mgr.patch(url, { status: 'archived' }));
  const u = `${url}/approvals/${(await find(x)).id}`;
  isErr(await decide('mgr', x, 'approve'), 409, 'project_archived');
  isErr(await decide('mgr', x, 'reject'), 409, 'project_archived');
  isErr(await c.ali.del(u), 409, 'project_archived');
  ok(await c.mgr.patch(url, { status: 'active' }));
  ok(await decide('mgr', x, 'approve'));
  assert.equal((await now(x)).percent, 40);
});

test('turned off: open requests can still be decided, and new changes apply at once', async () => {
  const x = await mk();
  ok(await edit('ali', x, { percent: 40 }));
  ok(await turn(false));
  assert.equal((await edit('ali', x, { test_status: 'failed' })).status, 200);
  assert.equal((await c.mgr.get(url + '/approvals/count')).data.open, 1);
  ok(await decide('mgr', x, 'approve'));
  assert.deepEqual([(await now(x)).percent, (await now(x)).test_status], [40, 'failed']);
});

test('a role that is given task.approve decides and applies directly; nobody decides their own request', async () => {
  const x = await mk(), y = await mk({ assignee_id: id.sami });
  ok(await edit('ali', x, { percent: 40 })); ok(await edit('sami', y, { percent: 40 }));
  const own = await find(x), other = await find(y);
  isErr(await c.ali.post(`${url}/approvals/${other.id}/approve`, { revision: 1 }), 403, 'forbidden');
  isErr(await c.obs.post(`${url}/approvals/${other.id}/reject`, { revision: 1 }), 403, 'forbidden');
  assert.deepEqual(await news('ali'), []);
  await cells({ 'member:task.progress.any': true, 'member:task.approve': true });
  for (const how of ['approve', 'reject']) {
    const r = await c.ali.post(`${url}/approvals/${own.id}/${how}`, { revision: 1 });
    assert.deepEqual([r.status, r.data.reason], [403, 'own_request']);
  }
  ok(await c.ali.post(`${url}/approvals/${other.id}/approve`, { revision: 1 }));
  assert.equal((await now(y)).percent, 40);
  assert.equal((await edit('ali', y, { percent: 50 })).status, 200);
});

test('news: approvers only, while they may approve and it is open; administrators where nobody else can', async () => {
  const x = await mk();
  ok(await edit('ali', x, { percent: 40 }));
  assert.deepEqual([(await news('mgr')).length, (await news('mgr2')).length, (await news('root')).length, (await news('sami')).length], [1, 1, 0, 0]);
  await cells({ 'manager:task.approve': false });
  assert.deepEqual(await news('mgr'), []);
  assert.equal((await c.mgr.get('/me/notifications/count')).data.unread, 0);
  assert.equal((await edit('mgr', x, { percent: 70 })).status, 202, 'a manager without the permission asks too');
  assert.deepEqual(await news('root'), [['request_asked', x.number, 'mgr name']]);
  await cells({ 'manager:task.approve': true });
  assert.equal((await news('mgr')).length, 1);
  const q = (await page('mgr2')).open.find(w => w.requester === 'ali name');
  ok(await c.mgr2.post(`${url}/approvals/${q.id}/approve`, { revision: q.revision }));
  assert.deepEqual((await news('mgr')).filter(n => n[0] === 'request_asked'), [], 'decided by someone else');
  // the change of ali made the request of mgr outdated
  assert.equal((await page('mgr2')).open[0].changes[0].now, 40);
});

test('signals reach the approvers, the requester and nobody else, without content', async () => {
  const listen = async who => {
    const res = await fetch(t.base + '/me/live', { headers: { cookie: c[who].cookie() } }), got = [], dec = new TextDecoder();
    (async () => { for await (const b of res.body) got.push(dec.decode(b)); })().catch(() => {});
    return () => got.join('').match(/event: notifications\ndata: .*/g) ?? [];
  };
  const x = await mk(), m = await listen('mgr2'), a = await listen('ali'), s = await listen('sami'), soon = () => new Promise(r => setTimeout(r, 60));
  await soon();
  ok(await edit('ali', x, { percent: 40 })); await soon();
  assert.deepEqual([m(), a().length, s().length], [[`event: notifications\ndata: {"task_id":${x.id}}`], 1, 0]);
  ok(await decide('mgr', x, 'approve')); await soon();
  assert.deepEqual([m().length, a().length, s().length], [2, 2, 0]);
});

test('email: the request to the approver, the decision to the requester, each to the right page', async () => {
  const { newsMail } = await import('../src/services/mailtext.js'), { listNotifications } = await import('../src/services/notifications.js');
  const x = await mk();
  ok(await edit('ali', x, { percent: 40 }));
  const mail = async who => newsMail({ lang: 'en', brand: { color: '#171717' }, base: 'https://x.test' }, { full_name: who }, (await listNotifications({ id: id[who], is_system_admin: false }, { unread: true })).filter(n => n.kind.startsWith('request')));
  let m = await mail('mgr');
  assert.equal(m.subject, `ali name asks you to approve a change in ERP-${x.number}`);
  assert.ok(m.text.includes(`https://x.test/projects/${pid}/approvals`));
  ok(await decide('mgr', x, 'reject', { reason: 'private words' }));
  m = await mail('ali');
  assert.equal(m.subject, `mgr name rejected your change in ERP-${x.number}`);
  assert.ok(m.text.includes(`/projects/${pid}/task/${x.number}`) && !m.text.includes('private words'));
});

test('isolation: requests of another project do not exist here, and the database refuses them', async () => {
  const x = await mk();
  ok(await edit('ali', x, { percent: 40 }));
  const q = await find(x), other = '/projects/' + (await c.stranger.get('/projects')).data.projects[0].id, oid = Number(other.split('/')[2]);
  for (const [m, p, b] of [['POST', `/approvals/${q.id}/approve`, { revision: 1 }], ['POST', `/approvals/${q.id}/reject`, { revision: 1 }], ['DELETE', `/approvals/${q.id}`]]) isErr(await c.stranger.call(m, other + p, b), 404, 'request_not_found');
  assert.equal(ok(await c.stranger.post(other + '/approvals/approve', { requests: [{ id: q.id, revision: 1 }] })).results[0].error, 'request_not_found');
  assert.deepEqual(ok(await c.stranger.get(other + '/approvals')), { total: 0, open: [], decided: [] });
  assert.equal((await c.client1.get(url + '/approvals')).status, 403);
  await assert.rejects(sql(`INSERT INTO change_requests(project_id, task_id, requester_id, before, after, task_version, day) VALUES ($1,$2,$3,'{}','{}',1,'2030-01-01')`, [oid, x.id, id.ali]), /foreign key/);
  assert.equal((await now(x)).percent, 0);
});

test('200 tasks at once are asked for and approved in reasonable time', async t2 => {
  await cells({ 'member:task.progress.any': true, 'member:structure.edit': true });
  await sql(`INSERT INTO tasks(project_id, component_id, title_ar, title_en) SELECT $1, $2, 'م', 'bulk' FROM generate_series(1, 200)`, [pid, comp.id]);
  const ids = (await sql(`SELECT id FROM tasks WHERE title_en = 'bulk'`)).map(r => r.id);
  let at0 = performance.now();
  assert.deepEqual(ok(await c.ali.post(url + '/tasks/plan', { task_ids: ids, planned_due: '2030-01-01' })), { changed: 0, pending: 200 });
  const a = performance.now() - at0, list = (await page('mgr')).open;
  assert.equal(list.length, 200);
  at0 = performance.now();
  const { results } = ok(await c.mgr.post(url + '/approvals/approve', { requests: list.map(q => ({ id: q.id, revision: q.revision })) }));
  assert.ok(results.every(r => r.ok));
  t2.diagnostic(`asked in ${Math.round(a)} ms, approved in ${Math.round(performance.now() - at0)} ms`);
  assert.equal((await sql(`SELECT count(*)::int AS n FROM tasks WHERE title_en = 'bulk' AND planned_due = '2030-01-01'`))[0].n, 200);
});
