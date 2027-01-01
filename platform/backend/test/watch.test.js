// Following tasks, mentions in notes, and the news that comes from both.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, live, url, pid, other, comp, admin;
const c = {}, id = {};
before(async () => {
  t = await start();
  live = await import('../src/services/live.js');
  id.root = await t.addUser('root', { admin: true });
  for (const u of ['mgr', 'ali', 'sami', 'obs', 'client1', 'stranger']) id[u] = await t.addUser(u);
  for (const u of Object.keys(id)) c[u] = await t.signIn(u);
  admin = c.root;
  pid = (await admin.post('/projects', { code: 'ERP', name_ar: 'أ', name_en: 'A', manager_ids: [id.mgr] })).data.id;
  url = '/projects/' + pid;
  for (const [u, role] of [['ali', 'member'], ['sami', 'member'], ['obs', 'observer'], ['client1', 'client']]) await admin.post(url + '/members', { user_id: id[u], role });
  const g = (await c.mgr.post(url + '/groups', { name_ar: 'م', name_en: 'G' })).data;
  comp = (await c.mgr.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id })).data;
  other = '/projects/' + (await admin.post('/projects', { code: 'OTH', name_ar: 'ب', name_en: 'B', manager_ids: [id.stranger] })).data.id;
  await t.pool.query('DELETE FROM notifications');        // of being added to the project: test/invitations.test.js
});
after(() => { live.closeStreams(); return t.stop(); });

const ok = r => { assert.ok(r.status < 300, JSON.stringify(r.data)); return r.data; };
const mk = async (extra = {}, who = 'mgr') => ok(await c[who].post(url + '/tasks', { title_ar: 'مهمة', title_en: 'Task', component_id: comp.id, ...extra }));
const at = x => `${url}/tasks/${x.id}`;
const now = async x => (await c.mgr.get(`${url}/tasks/number/${x.number}`)).data.task;
const set = async (who, x, body) => ok(await c[who].patch(at(x), { version: (await now(x)).version, ...body }));
const note = async (who, x, text = 'ملاحظة') => ok(await c[who].post(at(x) + '/notes', { text }));
const watch = async (who, x) => (await c[who].get(at(x) + '/watch')).data;
const list = async (who, q = '') => (await c[who].get('/me/notifications' + q)).data.rows;
// what `who` has about task x, newest first
const about = async (who, x, q) => (await list(who, q)).filter(n => n.number === x.number).map(n => [n.kind, n.times, n.fields?.toSorted() ?? null]);
const count = async who => (await c[who].get('/me/notifications/count')).data.unread;
const clear = async (...who) => { for (const w of who) await c[w].post('/me/notifications/read', { up_to: 2147483647 }); };
async function listen(who) {
  const res = await fetch(t.base + '/me/live', { headers: { cookie: c[who].cookie() } }), got = [], dec = new TextDecoder();
  (async () => { for await (const b of res.body) got.push(dec.decode(b)); })().catch(() => {});
  return () => got.join('').match(/event: notifications\ndata: .*/g) ?? [];
}
const soon = () => new Promise(r => setTimeout(r, 60));

test('people follow what they create, are given or write on, and stopping lasts', async () => {
  const x = await mk({ assignee_id: id.ali }), names = async () => (await watch('mgr', x)).watchers.map(w => w.username).sort();
  assert.deepEqual(await names(), ['ali', 'mgr']);
  assert.deepEqual([(await watch('mgr', x)).watching, (await watch('sami', x)).watching], [true, false]);
  assert.deepEqual(Object.keys((await watch('mgr', x)).watchers[0]).sort(), ['full_name', 'username']);
  await note('sami', x);
  assert.deepEqual(await names(), ['ali', 'mgr', 'sami']);
  const before = [(await now(x)).version, (await c.mgr.get(url + '/audit')).data.rows.length];
  assert.equal(ok(await c.sami.del(at(x) + '/watch')).watching, false);
  assert.equal(ok(await c.sami.del(at(x) + '/watch')).watching, false);
  assert.equal(ok(await c.obs.put(at(x) + '/watch', {})).watching, true);
  assert.deepEqual([(await now(x)).version, (await c.mgr.get(url + '/audit')).data.rows.length], before, 'a personal setting');
  await clear('sami');
  await note('sami', x); await set('mgr', x, { assignee_id: id.sami });
  assert.deepEqual(await names(), ['ali', 'mgr', 'obs'], 'nothing starts it again but the person');
  assert.deepEqual(await about('sami', x, '?unread=1'), [['assigned', 1, null]]);
  await note('ali', x);
  assert.deepEqual(await about('sami', x, '?unread=1'), [['assigned', 1, null]]);
  assert.equal(ok(await c.sami.put(at(x) + '/watch', {})).watching, true);
});

test('news: not for the one who did it, one row per task and kind that counts up and moves to the top', async () => {
  await clear('mgr', 'ali', 'obs');
  const x = await mk({ assignee_id: id.ali }), y = await mk({ assignee_id: id.ali });
  ok(await c.obs.put(at(x) + '/watch', {})); ok(await c.obs.put(at(y) + '/watch', {}));
  assert.deepEqual(await about('ali', x), [['assigned', 1, null]]);
  await set('ali', x, { percent: 40, test_status: 'failed' });
  await set('ali', y, { percent: 10 });
  assert.deepEqual(await about('ali', x), [['assigned', 1, null]]);
  assert.deepEqual(await about('mgr', x), [['change', 1, ['percent', 'test_status']]]);
  assert.deepEqual((await list('obs')).slice(0, 2).map(n => n.number), [y.number, x.number]);
  await set('mgr', x, { priority: 'high', planned_due: '2030-01-01' });
  assert.deepEqual(await about('obs', x), [['change', 2, ['percent', 'planned_due', 'priority', 'test_status']]]);
  const top = (await list('obs'))[0];
  assert.deepEqual([top.number, top.actor, top.project_code, top.read], [x.number, 'mgr name', 'ERP', false]);
  assert.deepEqual(await about('mgr', x), [['change', 1, ['percent', 'test_status']]], 'their own change does not count');
  // what followers do not hear about
  await set('mgr', x, { title_en: 'Other', effort_hours: 3, labels: [] });
  assert.equal((await about('obs', x))[0][1], 2);
  await note('mgr', x, 'secret text'); await note('ali', x);
  const rows = await list('obs');
  assert.deepEqual([rows[0].kind, rows[0].times, rows[0].actor], ['note', 2, 'ali name']);
  assert.ok(!JSON.stringify(rows).includes('secret text'));
});

test('reading: what came after the list was shown stays unread, also when it counted on in the same row', async () => {
  await clear('obs');
  const x = await mk(), y = await mk();
  for (const z of [x, y]) { ok(await c.obs.put(at(z) + '/watch', {})); await note('mgr', z); }
  const seen = await list('obs', '?unread=1');
  assert.deepEqual(seen.map(n => n.number), [y.number, x.number]);
  await note('mgr', x);
  await c.obs.post('/me/notifications/read', { up_to: seen[0].id });
  assert.deepEqual(await about('obs', x, '?unread=1'), [['note', 2, null]]);
  assert.deepEqual(await about('obs', y, '?unread=1'), []);
  const [n] = await list('obs', '?unread=1');
  await c.ali.post('/me/notifications/read', { ids: [n.id] });
  assert.equal(await count('obs'), 1, 'not by someone else');
  await c.obs.post('/me/notifications/read', { ids: [n.id, 'x', -1, 1e12, null] });
  assert.deepEqual([await count('obs'), (await list('obs', '?unread=1')).length], [0, 0]);
  await note('mgr', x);
  assert.deepEqual(await about('obs', x), [['note', 1, null], ['note', 2, null]]);
  // reading and news at the same time: no news is lost, nothing fails
  for (let i = 0; i < 5; i++) {
    const top = (await list('obs'))[0].id;
    await Promise.all([note('mgr', x), note('ali', y), c.obs.post('/me/notifications/read', { up_to: top }).then(ok), c.obs.post('/me/notifications/read', { ids: [top] }).then(ok)]);
    assert.ok((await about('obs', x, '?unread=1')).length === 1 && (await about('obs', y, '?unread=1')).length === 1);
  }
});

test('mentions: whoever may see tasks, once per note, and nothing for or about anyone else', async () => {
  const x = await mk({ assignee_id: id.ali });
  await clear('ali', 'sami', 'obs', 'mgr');
  const res = await note('mgr', x, 'مرحبا @Ali و @sami. و @obs @mgr @client1 @stranger @nobody @root @ali');
  assert.deepEqual(Object.keys(res).sort(), ['at', 'by_id', 'by_name', 'id', 'text'], 'the answer does not say who was reached');
  for (const who of ['ali', 'sami', 'obs', 'root']) assert.deepEqual((await about(who, x, '?unread=1')), [['mention', 1, null]], who);
  for (const who of ['mgr', 'client1', 'stranger']) assert.deepEqual(await list(who, '?unread=1'), [], who);
  assert.equal((await t.pool.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = ANY($1)', [[id.client1]])).rows[0].n, 0);
  assert.equal((await watch('sami', x)).watching, false, 'a mention does not start following');
  await note('mgr', x, '@ali'); await note('mgr', x, 'بلا إشارة');
  assert.deepEqual(await about('ali', x, '?unread=1'), [['note', 1, null], ['mention', 1, null], ['mention', 1, null]]);
});

test('assignment: the new person hears "assigned" only, the others that it changed', async () => {
  const x = await mk({ assignee_id: id.ali });
  ok(await c.sami.put(at(x) + '/watch', {}));
  await clear('ali', 'sami');
  await set('mgr', x, { assignee_id: id.sami, planned_due: '2030-02-02' });
  assert.deepEqual(await about('sami', x, '?unread=1'), [['assigned', 1, null]]);
  assert.deepEqual(await about('ali', x, '?unread=1'), [['change', 1, ['assignee_id', 'planned_due']]]);
  assert.equal((await list('sami'))[0].actor, 'mgr name');
  const own = await mk({ assignee_id: id.mgr });
  assert.deepEqual(await about('mgr', own), []);
});

test('board, files, checklist, archiving and restoring are news; group and milestone changes are not', async () => {
  const x = await mk({ assignee_id: id.ali }), fields = async () => { const r = await about('mgr', x, '?unread=1'); await clear('mgr'); return r; };
  await clear('mgr');
  ok(await c.ali.post(at(x) + '/move', { stage: 'doing', version: x.version }));
  assert.deepEqual(await fields(), [['change', 1, ['board_column']]]);
  ok(await c.ali.post(at(x) + '/move', { stage: 'review', version: (await now(x)).version }));
  assert.deepEqual(await fields(), [['change', 1, ['board_column', 'percent', 'review_status']]]);
  const item = ok(await c.ali.post(at(x) + '/checklist', { text: 'بند' }));
  await c.ali.patch(`${at(x)}/checklist/${item.id}`, { done: true }); await c.ali.patch(`${at(x)}/checklist/${item.id}`, { done: true });
  assert.deepEqual(await fields(), [['change', 2, ['checklist']]]);
  const f = ok(await c.ali.post(at(x) + '/attachments', { name: 'a.txt', size: 2 }));
  assert.deepEqual(await fields(), [], 'an upload is news when it is finished');
  ok(await c.ali.put(`${url}/attachments/${f.id}/parts/0`, { data: 'aGk=' }));
  ok(await c.ali.post(`${url}/attachments/${f.id}/finish`)); ok(await c.ali.post(`${url}/attachments/${f.id}/finish`));
  assert.deepEqual(await fields(), [['change', 1, ['files']]]);
  await clear('ali');
  ok(await c.mgr.post(at(x) + '/archive'));
  const [n] = await list('ali', '?unread=1');
  assert.deepEqual([n.kind, n.fields, n.archived], ['change', ['archived'], true]);
  // archived: notes and following are refused, and leave nothing
  assert.equal((await c.sami.post(at(x) + '/notes', { text: '@ali' })).data.error, 'item_archived');
  assert.equal((await c.sami.put(at(x) + '/watch', {})).data.error, 'item_archived');
  assert.equal(await count('ali'), 1);
  assert.ok(!(await about('ali', x)).some(r => r[0] === 'assigned'), 'an assignment is not shown while the task is archived');
  ok(await c.mgr.post(at(x) + '/restore'));
  assert.deepEqual(await about('ali', x, '?unread=1'), [['change', 2, ['archived', 'restored']]]);
  await clear('ali', 'mgr');
  await c.mgr.post(url + '/milestones', { name_ar: 'x', name_en: 'x', due_date: '2030-01-01' }); await c.mgr.patch(`${url}/components/${comp.id}`, { weight: 2 });
  assert.equal(await count('ali'), 0);
});

test('a refused or failed change leaves no news and sends no signal', async () => {
  const x = await mk({ assignee_id: id.ali }), y = await mk({ assignee_id: id.ali, planned_start: '2031-05-05' });
  await clear('ali');
  const heard = await listen('ali'), rows = async () => (await t.pool.query('SELECT count(*)::int AS n FROM notifications')).rows[0].n, n = await rows();
  assert.equal((await c.mgr.post(url + '/tasks/plan', { task_ids: [x.id, y.id], planned_due: '2031-01-01' })).data.error, 'due_before_start');
  assert.equal((await c.mgr.patch(at(x), { version: x.version, assignee_id: id.sami, depends_on: [x.id] })).data.error, 'dependency_circle');
  await t.pool.query(`CREATE FUNCTION fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'no'; END $$; CREATE TRIGGER aaa_fail BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION fail_audit()`);
  assert.equal((await c.sami.post(at(x) + '/notes', { text: '@ali' })).status, 500);
  await t.pool.query('DROP TRIGGER aaa_fail ON audit_log; DROP FUNCTION fail_audit');
  await soon();
  assert.deepEqual([await rows(), heard(), (await watch('sami', x)).watching], [n, [], false]);
});

test('signals go to those who got something, with nothing but the task id', async () => {
  const x = await mk(), ears = {};
  for (const who of ['mgr', 'ali', 'sami', 'obs', 'client1', 'stranger']) ears[who] = await listen(who);
  const got = async () => { await soon(); return Object.keys(ears).filter(w => ears[w]().length); };
  await note('mgr', x, '@ali @client1 @stranger');
  assert.deepEqual(await got(), ['ali']);
  assert.deepEqual(ears.ali(), [`event: notifications\ndata: {"task_id":${x.id}}`]);
  await set('mgr', x, { assignee_id: id.sami });
  assert.deepEqual(await got(), ['ali', 'sami']);
  await set('mgr', x, { planned_due: '2032-03-04' });
  await soon();
  const { dailyWork } = await import('../src/services/notifications.js');
  const n = ears.sami().length;
  await dailyWork('2032-03-03'); await soon();
  assert.equal(ears.sami().length, n + 1, 'the hourly job');
  await dailyWork('2032-03-03'); await soon();
  assert.equal(ears.sami().length, n + 1, 'nothing new, no signal');
  assert.deepEqual([ears.obs(), ears.client1(), ears.stranger()], [[], [], []]);
});

test('two notes at the same moment count as two', async () => {
  const x = await mk();
  ok(await c.obs.put(at(x) + '/watch', {}));
  await clear('obs', 'mgr');
  await Promise.all([note('ali', x), note('sami', x), note('ali', x, '@obs')]);
  assert.deepEqual((await about('mgr', x, '?unread=1')), [['note', 3, null]]);
  assert.deepEqual((await about('obs', x, '?unread=1')).map(r => [r[0], r[1]]).sort(), [['mention', 1], ['note', 2]]);
  // files take only a shared lock on the task
  const start2 = async who => { const f = ok(await c[who].post(at(x) + '/attachments', { name: who, size: 2 })); ok(await c[who].put(`${url}/attachments/${f.id}/parts/0`, { data: 'aGk=' })); return () => c[who].post(`${url}/attachments/${f.id}/finish`).then(ok); };
  const ends = [await start2('ali'), await start2('sami'), await start2('ali')];
  await Promise.all(ends.map(f => f()));
  assert.deepEqual((await about('mgr', x, '?unread=1'))[0], ['change', 3, ['files']]);
});

test('what is shown follows the access the reader has now', async () => {
  const x = await mk({ assignee_id: id.ali });
  await clear('ali', 'mgr');
  await note('mgr', x, '@ali'); await set('mgr', x, { priority: 'urgent' });
  const kinds = async () => (await list('ali', '?unread=1')).map(n => n.kind);
  const role = r => admin.patch(`${url}/members/${id.ali}`, { role: r }).then(ok);
  assert.deepEqual(await kinds(), ['change', 'mention']);
  await role('observer'); assert.deepEqual([await kinds(), await count('ali')], [['change', 'mention'], 2]);
  assert.ok(!(await list('ali')).some(n => n.kind === 'assigned'));
  await role('client'); assert.deepEqual([await list('ali'), await count('ali')], [[], 0]);
  assert.equal((await c.ali.get(at(x) + '/watch')).status, 403);
  assert.deepEqual((await watch('mgr', x)).watchers.map(w => w.username), ['mgr'], 'nor is a client among the followers');
  await note('mgr', x, '@ali');
  await role('member'); assert.deepEqual(await kinds(), ['change', 'mention'], 'and nothing was kept for later');
  ok(await admin.del(`${url}/members/${id.ali}`));
  assert.deepEqual([await list('ali'), await count('ali')], [[], 0]);
  assert.equal((await c.ali.put(at(x) + '/watch', {})).status, 404);
  await note('mgr', x, '@ali');
  ok(await admin.post(url + '/members', { user_id: id.ali, role: 'member' }));
  assert.deepEqual(await kinds(), ['project_added', 'change', 'mention']);
});

test('chat mentions: only with chat.use, and not of a deleted message; never mistaken for a task', async () => {
  await clear('ali', 'client1');
  const x = await mk(), ch = (await t.pool.query('SELECT id FROM channels WHERE project_id = $1', [pid])).rows[0].id;
  // the id of the message is also the id of a task
  const m = (await t.pool.query(`INSERT INTO messages(id, project_id, channel_id, user_id, text) OVERRIDING SYSTEM VALUE VALUES ($1,$2,$3,$4,'secret text') RETURNING id`, [x.id, pid, ch, id.sami])).rows[0].id;
  for (const u of ['ali', 'client1', 'stranger', 'obs']) await t.pool.query(`INSERT INTO notifications(user_id, project_id, kind, entity_id, actor_id) VALUES ($1,$2,'chat_mention',$3,$4)`, [id[u], pid, m, id.sami]);
  const [n] = await list('ali', '?unread=1');
  assert.deepEqual([n.kind, n.message_id, n.channel_id, n.channel_general, n.actor, n.number, n.name_ar], ['chat_mention', m, ch, true, 'sami name', null, null]);
  assert.ok(!JSON.stringify(n).includes('secret'));
  assert.deepEqual([await list('client1'), (await list('stranger')).length], [[], 0]);
  const { forgetSettings } = await import('../src/services/settings.js');
  const store = async v => { await t.pool.query(`INSERT INTO app_settings(key, value) VALUES ('permissions', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(v)]); forgetSettings(); };
  await store({ 'member:chat.use': false });
  assert.deepEqual([(await list('ali', '?unread=1')).length, await count('ali')], [0, 0]);
  assert.equal((await list('obs')).filter(r => r.kind === 'chat_mention').length, 1);
  await store({});
  assert.equal(await count('ali'), 1);
  await t.pool.query(`UPDATE messages SET deleted_at = now(), text = '' WHERE id = $1`, [m]);
  assert.equal(await count('ali'), 0);
});

test('isolation: tasks of another project, roles, and an archived project', async () => {
  const x = await mk({ assignee_id: id.ali }), y = `${other}/tasks/${x.id}/watch`;
  for (const m of ['GET', 'PUT', 'DELETE']) {
    const body = m === 'PUT' ? {} : undefined;
    assert.deepEqual([(await c.stranger.call(m, y, body)).data.error, (await c.stranger.call(m, at(x) + '/watch', body)).data.error], ['task_not_found', 'project_not_found'], m);
    assert.equal((await c.client1.call(m, at(x) + '/watch', body)).status, 403);
    assert.equal((await c.mgr.call(m, `${url}/tasks/999999/watch`, body)).status, 404);
  }
  assert.equal((await watch('mgr', x)).watchers.length, 2);
  await clear('ali'); await note('mgr', x, '@ali');
  ok(await c.mgr.patch(url, { status: 'archived' }));
  assert.equal((await c.sami.put(at(x) + '/watch', {})).data.error, 'project_archived');
  assert.equal((await c.sami.get(at(x) + '/watch')).status, 200);
  assert.equal(await count('ali'), 0);
  ok(await c.mgr.patch(url, { status: 'active' }));
  assert.equal(await count('ali'), 1);
});

test('200 tasks at once: one row per follower and task, in one statement', async () => {
  const people = (await t.pool.query(`INSERT INTO users(username, full_name, password_hash) SELECT 'f' || i, 'F ' || i, 'x' FROM generate_series(1, 30) i RETURNING id`)).rows.map(r => r.id);
  await t.pool.query(`INSERT INTO project_members(project_id, user_id, role) SELECT $1, unnest($2::int[]), 'observer'`, [pid, people]);
  const ids = (await t.pool.query(`INSERT INTO tasks(project_id, component_id, title_ar, title_en) SELECT $1, $2, 'x', 'x' FROM generate_series(1, 200) RETURNING id`, [pid, comp.id])).rows.map(r => r.id);
  const plan = async body => { const at = performance.now(); assert.deepEqual(ok(await c.mgr.post(url + '/tasks/plan', { task_ids: ids, ...body })), { changed: 200 }); return Math.round(performance.now() - at); };
  const alone = await plan({ priority: 'urgent' });
  await t.pool.query('INSERT INTO task_watchers SELECT $1, a, b, true FROM unnest($2::int[]) a, unnest($3::int[]) b', [pid, ids, [...people, id.sami]]);
  const times = [await plan({ priority: 'high' }), await plan({ priority: 'low', assignee_id: id.sami })];
  const n = async (kind, times) => (await t.pool.query('SELECT count(*)::int AS n FROM notifications WHERE kind = $1 AND times = $2 AND entity_id = ANY($3)', [kind, times, ids])).rows[0].n;
  assert.deepEqual([await n('change', 2), await n('change', 1), await n('assigned', 1)], [6000, 200, 200]);
  console.log(`# 200 tasks, 31 followers each: ${times.join(' ms, then ')} ms; without followers ${alone} ms`);
  assert.ok(Math.max(...times) < 5000);
});

test('a member who leaves or may no longer be assigned: followers of their open tasks hear of it, they themselves do not', async () => {
  for (const [who, go] of [['leaver1', i => c.mgr.del(`${url}/members/${i}`)], ['leaver2', i => c.mgr.patch(`${url}/members/${i}`, { role: 'observer' })]]) {
    id[who] = await t.addUser(who); c[who] = await t.signIn(who);
    ok(await admin.post(url + '/members', { user_id: id[who], role: 'member' }));
    const open = await mk({ assignee_id: id[who] }), done = await mk({ assignee_id: id[who] }), gone = await mk({ assignee_id: id[who] });
    await set('mgr', done, { percent: 100 }); ok(await c.mgr.post(at(gone) + '/archive'));
    for (const x of [open, done]) ok(await c.sami.put(at(x) + '/watch', {}));
    await clear('sami', who);
    ok(await go(id[who]));
    assert.deepEqual(await about('sami', open), [['change', 1, ['assignee_id']]], who);
    assert.deepEqual([(await about('sami', done, '?unread=1')).length, await count(who), (await now(open)).assignee_id], [0, 0, null]);
  }
});
