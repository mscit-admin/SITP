// A project made from another one, and a task made from another one.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, root, cal, src, who = {}, n = 0;
const rows = async (sql, ...p) => (await t.pool.query(sql, p)).rows, one = async (...a) => (await rows(...a))[0];
const copy = (from, body = {}, c = root) => c.post(`/projects/${from}/copy`, { code: 'CP' + ++n, name_ar: 'نسخة', name_en: 'Copy', ...body });
const made = async (...a) => { const r = await copy(...a); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
// every table that says something about a project, without ids
const counts = async id => Object.fromEntries(await Promise.all(['groups', 'components', 'tasks', 'project_members', 'labels', 'task_labels', 'board_columns', 'checklist_items', 'milestones', 'task_dependencies',
  'task_notes', 'attachments', 'attachment_parts', 'task_watchers', 'project_snapshots', 'change_requests', 'notifications', 'messages', 'channels', 'chat_groups', 'audit_log']
  .map(async x => [x, (await one(`SELECT count(*)::int AS n FROM ${x} WHERE project_id = $1`, id)).n])));
const tasksOf = id => rows(`SELECT t.*, c.name_en AS component, u.username FROM tasks t JOIN components c ON c.id = t.component_id LEFT JOIN users u ON u.id = t.assignee_id WHERE t.project_id = $1 ORDER BY t.number`, id);

before(async () => {
  t = await start();
  cal = await import('../src/services/calendar.js');
  await t.addUser('root', { admin: true }); root = await t.signIn('root');
  const id = (await root.post('/projects', { code: 'SRC', name_ar: 'الأصل', name_en: 'Source', description: 'About it', start_date: '2025-01-05', due_date: '2025-02-27', approval_required: true, labels: { task_en: 'Functions' } })).data.id, url = '/projects/' + id;
  for (const role of ['manager', 'member', 'observer', 'client', 'left']) {
    const uid = await t.addUser(role);
    assert.equal((await root.post(url + '/members', { user_id: uid, role: role === 'left' ? 'member' : role })).status, 201);
    who[role] = await t.signIn(role); who[role].id = uid;
  }
  await t.addUser('outsider'); who.outsider = await t.signIn('outsider');
  const add = async (kind, f) => { const r = await root.post(`${url}/${kind}`, f); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
  const both = x => ({ name_ar: x + ' ع', name_en: x }), task = (x, component_id, f = {}) => add('tasks', { title_ar: x + ' ع', title_en: x, component_id, ...f });
  // made in another order than they are sorted in
  const g2 = await add('groups', { ...both('G2'), sort: 2, weight: 3 }), g1 = await add('groups', { ...both('G1'), sort: 1 }), gone = await add('groups', both('G gone'));
  const c2 = await add('components', { ...both('C2'), group_id: g2.id, weight: 2.5 }), c1 = await add('components', { ...both('C1'), group_id: g1.id }), cGone = await add('components', { ...both('C gone'), group_id: g1.id }), cUnder = await add('components', { ...both('C under'), group_id: gone.id });
  const red = await add('labels', { name: 'red', color: 'red' }), rare = await add('labels', { name: 'only archived', color: 'blue' });
  const b = await task('B', c2.id, { planned_start: '2025-01-12', planned_due: '2025-01-16', effort_hours: 7.5, weight: 4, priority: 'high', type: 'bug', description: 'How', assignee_id: who.member.id, labels: [red.id] });
  const a = await task('A', c1.id, { planned_start: '2025-01-05', planned_due: '2025-01-09', sort: 5, assignee_id: who.left.id });
  const first = await task('First', c1.id, { sort: 1, planned_due: '2025-01-10' });
  const x = await task('X archived', c1.id, { labels: [rare.id, red.id], planned_due: '2024-12-01' }), y = await task('Y', cGone.id), z = await task('Z', cUnder.id, { depends_on: [a.id] });
  await root.patch(`${url}/tasks/${b.id}`, { depends_on: [a.id, x.id, y.id], version: 1 });
  await root.patch(`${url}/tasks/${a.id}`, { depends_on: [first.id], version: 1 });
  for (const text of ['one', 'two']) { const i = await add(`tasks/${b.id}/checklist`, { text }); await root.patch(`${url}/tasks/${b.id}/checklist/${i.id}`, { done: true }); }
  await add(`tasks/${x.id}/checklist`, { text: 'of the archived' });
  await add(`tasks/${b.id}/notes`, { text: 'a note' });
  const { columns_revision } = (await root.get(url + '/plan')).data;
  assert.equal((await root.put(url + '/board/columns', { revision: columns_revision, columns: ['todo', 'doing', 'doing', 'review', 'done'].map((stage, i) => ({ stage, name_ar: 'عمود ' + i, name_en: 'Col ' + i })) })).status, 200);
  const col = (await one(`SELECT id FROM board_columns WHERE project_id = $1 AND sort = 2`, id)).id;
  const v = async i => (await one('SELECT version FROM tasks WHERE id = $1', i)).version;
  assert.equal((await root.post(`${url}/tasks/${b.id}/move`, { column: col, version: await v(b.id) })).status, 200);
  assert.equal((await root.patch(`${url}/tasks/${a.id}`, { percent: 100, test_status: 'passed', review_status: 'approved', version: await v(a.id) })).status, 200);
  const m = await add('milestones', { ...both('M1'), due_date: '2025-01-16' }), mGone = await add('milestones', { ...both('M gone'), due_date: '2024-01-16' });
  await root.patch(`${url}/milestones/${m.id}`, { done_date: '2025-01-15' });
  await root.post(`${url}/milestones/${mGone.id}/archive`);
  assert.equal((await who.member.patch(`${url}/tasks/${b.id}`, { percent: 40, version: await v(b.id) })).status, 202);      // a request
  const file = (await one(`INSERT INTO attachments(project_id, task_id, name, type, size, uploaded_by, ready_at) VALUES ($1,$2,'f','text/plain',1,$3,now()) RETURNING id`, id, b.id, who.member.id)).id;
  await t.pool.query(`INSERT INTO attachment_parts VALUES ($1,$2,0,'x')`, [id, file]);
  await t.pool.query(`INSERT INTO project_snapshots VALUES ($1,'2025-01-06',5)`, [id]);
  await t.pool.query(`INSERT INTO messages(project_id, channel_id, user_id, text) SELECT $1, id, $2, 'hello' FROM channels WHERE project_id = $1`, [id, who.member.id]);
  for (const [k, i] of [['tasks', x.id], ['components', cGone.id], ['groups', gone.id]]) assert.equal((await root.post(`${url}/${k}/${i}/archive`)).status, 200);
  await t.pool.query('UPDATE users SET is_active = false WHERE id = $1', [who.left.id]);
  src = { id, url, a, b, first, x, y, z, c1, c2, g1, g2, red, rare };
});
after(() => t.stop());

test('who may: system administrators only, and nobody learns of a project that is not theirs', async () => {
  for (const r of ['manager', 'member', 'observer', 'client']) assert.equal((await copy(src.id, {}, who[r])).status, 403, r);
  const out = await copy(src.id, {}, who.outsider), none = await copy(999999, {}, who.outsider);
  assert.deepEqual([out.status, out.data], [404, { error: 'project_not_found' }]);
  assert.deepEqual([none.status, none.data], [404, out.data]);
  assert.equal((await copy(999999)).status, 404);
  assert.equal((await one('SELECT count(*)::int AS n FROM projects')).n, 1);
});

test('the defaults: the plan without the progress, in the order of the structure, one start date for all of it', async () => {
  const before = await counts(src.id), told = (await one('SELECT count(*)::int AS n FROM notifications')).n;
  const { project: p, copied } = await made(src.id, { code: 'new-1', start_date: '2026-03-01' });
  assert.deepEqual([p.code, p.name_en, p.status, p.start_date, p.description, p.labels, p.approval_required], ['NEW-1', 'Copy', 'planning', '2026-03-01', 'About it', { task_en: 'Functions' }, true]);
  assert.deepEqual(copied, { groups: 2, components: 2, tasks: 3, dependencies: 2, members: 0, assigned: 0, copied_labels: 2, board_columns: 5, checklist_items: 2, milestones: 1 });
  const list = await tasksOf(p.id);
  assert.deepEqual(list.map(x => [x.number, x.title_en, x.title_ar, x.component, x.planned_start, x.planned_due]), [
    [1, 'First', 'First ع', 'C1', null, '2026-03-05'],                                       // was due on a Friday: by the Thursday
    [2, 'A', 'A ع', 'C1', '2026-03-01', '2026-03-05'], [3, 'B', 'B ع', 'C2', '2026-03-08', '2026-03-12']]);
  for (const x of list) assert.deepEqual([x.percent, x.test_status, x.review_status, x.actual_start, x.actual_done, x.board_column_id, x.version, x.assignee_id, x.archived_at], [0, 'not_tested', 'not_reviewed', null, null, null, 1, null, null]);
  const b = list[2];
  assert.deepEqual([b.effort_hours, b.weight, b.priority, b.type, b.description, list[0].sort], [7.5, 4, 'high', 'bug', 'How', 1]);
  assert.deepEqual(await rows('SELECT name_en, weight, sort FROM groups WHERE project_id = $1 ORDER BY id', p.id), [{ name_en: 'G1', weight: 1, sort: 1 }, { name_en: 'G2', weight: 3, sort: 2 }]);
  assert.deepEqual(await rows('SELECT name_en, weight FROM components WHERE project_id = $1 ORDER BY id', p.id), [{ name_en: 'C1', weight: 1 }, { name_en: 'C2', weight: 2.5 }]);
  assert.deepEqual(await rows('SELECT text, done_at, done_by, task_id FROM checklist_items WHERE project_id = $1 ORDER BY sort', p.id), ['one', 'two'].map(text => ({ text, done_at: null, done_by: null, task_id: b.id })));
  assert.deepEqual(await rows('SELECT name_en, due_date, done_date FROM milestones WHERE project_id = $1', p.id), [{ name_en: 'M1', due_date: '2026-03-12', done_date: null }]);
  assert.deepEqual((await rows('SELECT stage, name_en FROM board_columns WHERE project_id = $1 ORDER BY sort', p.id)).map(c => c.stage + c.name_en), ['todoCol 0', 'doingCol 1', 'doingCol 2', 'reviewCol 3', 'doneCol 4']);
  // the label of an archived task is a label of the project, so it comes, and nothing carries it
  assert.deepEqual(await rows('SELECT l.name, l.color, x.task_id FROM labels l LEFT JOIN task_labels x ON x.label_id = l.id WHERE l.project_id = $1 ORDER BY l.name', p.id), [{ name: 'only archived', color: 'blue', task_id: null }, { name: 'red', color: 'red', task_id: b.id }]);
  // the dates of the project: 39 working days after its start, as before
  const c = await cal.loadCalendar(t.pool);
  assert.equal(c.count(p.start_date, p.due_date), c.count('2025-01-05', '2025-02-27'));
  // what never comes along
  const now = await counts(p.id);
  for (const k of ['project_members', 'task_notes', 'attachments', 'attachment_parts', 'task_watchers', 'project_snapshots', 'change_requests', 'notifications', 'messages', 'chat_groups']) assert.equal(now[k], 0, k);
  assert.equal(now.channels, 1);
  assert.deepEqual(await counts(src.id), before, 'the source is as it was');
  assert.equal((await one('SELECT count(*)::int AS n FROM notifications')).n, told);
  // two rows in the trail of the new project, none in that of the source
  const log = await rows('SELECT action, entity, entity_id, label, new_value FROM audit_log WHERE project_id = $1 ORDER BY seq', p.id);
  assert.deepEqual(log.map(x => [x.action, x.entity, x.entity_id, x.label]), [['create', 'project', p.id, 'نسخة'], ['copy', 'project', p.id, 'نسخة']]);
  assert.deepEqual([log[0].new_value.code, log[0].new_value.managers, log[0].new_value.due_date], ['NEW-1', [], p.due_date]);
  assert.deepEqual(log[1].new_value, { copied_from: 'SRC', groups: 2, components: 2, tasks: 3, dependencies: 2, copied_labels: 2, board_columns: 5, checklist_items: 2, milestones: 1 });
});

test('nothing in the copy refers to the source', async () => {
  const { project: p } = await made(src.id, { start_date: '2026-03-01', members: true, assignees: true });
  const ids = async (table, col = 'id') => (await rows(`SELECT ${col} AS v FROM ${table} WHERE project_id = $1 AND ${col} IS NOT NULL`, p.id)).map(r => r.v);
  const own = Object.fromEntries(await Promise.all(['groups', 'components', 'tasks', 'labels'].map(async x => [x, new Set(await ids(x))])));
  for (const [table, col, of] of [['components', 'group_id', 'groups'], ['tasks', 'component_id', 'components'], ['task_labels', 'task_id', 'tasks'], ['task_labels', 'label_id', 'labels'], ['checklist_items', 'task_id', 'tasks'],
    ['task_dependencies', 'task_id', 'tasks'], ['task_dependencies', 'depends_on_id', 'tasks'], ['task_watchers', 'task_id', 'tasks']]) {
    const used = await ids(table, col);
    assert.ok(used.length, table + '.' + col);
    for (const v of used) assert.ok(own[of].has(v), `${table}.${col} ${v}`);
  }
  for (const x of ['groups', 'components', 'tasks', 'labels']) for (const r of await rows(`SELECT id FROM ${x} WHERE project_id = $1`, src.id)) assert.ok(!own[x].has(r.id));
  const by = new Map((await tasksOf(p.id)).map(x => [x.id, x.title_en]));
  assert.deepEqual((await rows('SELECT task_id, depends_on_id FROM task_dependencies WHERE project_id = $1', p.id)).map(d => by.get(d.task_id) + '>' + by.get(d.depends_on_id)).sort(), ['A>First', 'B>A']);
  // new items go on from there: numbers, ids
  const fresh = await root.post(`/projects/${p.id}/tasks`, { title_ar: 'x', title_en: 'x', component_id: [...own.components][0] });
  assert.deepEqual([fresh.status, fresh.data.number], [201, 4]);
});

test('people: none, with their roles, and with their tasks; who was disabled stays behind', async () => {
  const people = async id => (await rows('SELECT u.username, m.role FROM project_members m JOIN users u ON u.id = m.user_id WHERE project_id = $1 ORDER BY 1', id)).map(x => x.username + ':' + x.role);
  const told = (await one('SELECT count(*)::int AS n FROM notifications')).n;
  const a = await made(src.id, { members: true });
  assert.deepEqual(await people(a.project.id), ['client:client', 'manager:manager', 'member:member', 'observer:observer']);
  assert.deepEqual([a.copied.members, a.copied.assigned, (await tasksOf(a.project.id)).filter(x => x.assignee_id).length], [4, 0, 0]);
  const log = (await one(`SELECT new_value FROM audit_log WHERE project_id = $1 AND action = 'create'`, a.project.id)).new_value;
  assert.deepEqual([log.managers, log.members, log.observers, log.clients], [['manager'], ['member'], ['observer'], ['client']]);
  const b = await made(src.id, { members: true, assignees: true });
  assert.deepEqual((await tasksOf(b.project.id)).map(x => x.username), [null, null, 'member']);
  assert.deepEqual(await rows('SELECT user_id, watching FROM task_watchers WHERE project_id = $1', b.project.id), [{ user_id: who.member.id, watching: true }]);      // as after every assignment
  assert.equal(b.copied.assigned, 1);
  assert.equal((await one('SELECT count(*)::int AS n FROM notifications')).n, told, 'nobody is told');
  assert.equal((await who.member.get('/projects/' + b.project.id)).status, 200);
  assert.deepEqual((await copy(src.id, { assignees: true })).data, { error: 'invalid_field', field: 'assignees' });
});

test('each choice by itself, off and on', async () => {
  const off = { dates: false, labels: false, columns: false, checklists: false, milestones: false }, TABLES = { labels: ['labels', 'task_labels'], columns: ['board_columns'], checklists: ['checklist_items'] };
  const bare = (await made(src.id, { ...off, start_date: '2026-03-01' })).project, none = await counts(bare.id);
  assert.deepEqual([bare.start_date, bare.due_date], ['2026-03-01', null]);
  for (const x of await tasksOf(bare.id)) assert.deepEqual([x.planned_start, x.planned_due], [null, null]);
  assert.deepEqual([none.tasks, none.task_dependencies, none.labels, none.task_labels, none.board_columns, none.checklist_items, none.milestones], [3, 2, 0, 0, 0, 0, 0]);
  for (const [k, tables] of Object.entries(TABLES)) {
    const now = await counts((await made(src.id, { ...off, start_date: '2026-03-01', [k]: true })).project.id);
    for (const x of tables) { assert.ok(now[x] > 0, x); now[x] = 0; }
    assert.deepEqual(now, none, k);
  }
  // milestones are dates: they need both the dates and a new start
  const m = async f => (await made(src.id, { ...off, ...f })).copied.milestones;
  assert.deepEqual([await m({ milestones: true, start_date: '2026-03-01' }), await m({ milestones: true, dates: true }), await m({ milestones: true, dates: true, start_date: '2026-03-01' }), await m({ dates: true, start_date: '2026-03-01' })], [0, 0, 1, 0]);
  const open = (await made(src.id)).project;              // the defaults without a start date
  assert.deepEqual([open.start_date, open.due_date, (await tasksOf(open.id)).filter(x => x.planned_start || x.planned_due).length], [null, null, 0]);
});

test('a code that is taken, bad fields and dates out of range leave nothing behind', async () => {
  const state = async () => one(`SELECT (SELECT count(*) FROM projects) AS p, (SELECT count(*) FROM tasks) AS t, (SELECT count(*) FROM groups) AS g, (SELECT count(*) FROM labels) AS l, (SELECT count(*) FROM audit_log) AS a`), before = await state();
  for (const code of ['SRC', 'src']) assert.deepEqual(await copy(src.id, { code }).then(r => [r.status, r.data.error]), [409, 'code_taken']);
  for (const [f, error] of [[{ name_en: ' ' }, 'field_required'], [{ code: 'a b' }, 'invalid_code_format'], [{ notes: true }, 'unknown_field'], [{ members: 1 }, 'invalid_field'], [{ start_date: '2026-02-30' }, 'invalid_field'], [{ status: 'active' }, 'unknown_field'],
    [{ start_date: '2099-12-30' }, 'copy_dates_out_of_range']]) assert.deepEqual(await copy(src.id, f).then(r => [r.status, r.data.error]), [400, error], JSON.stringify(f));
  // two at the same time with one code: one project
  const two = await Promise.all([1, 2].map(() => copy(src.id, { code: 'TWIN' })));
  assert.deepEqual(two.map(r => r.status).sort(), [201, 409]);
  const after = await state();
  assert.deepEqual([after.p - before.p, after.t - before.t, after.a - before.a], [1, 3, 2]);
});

test('a copy of a copy, and of an archived project', async () => {
  const all = { start_date: '2026-03-01', members: true, assignees: true }, first = (await made(src.id, all)).project;
  assert.equal((await root.patch('/projects/' + first.id, { status: 'archived' })).status, 200);
  const second = (await made(first.id, { ...all, start_date: '2025-01-05' }));
  const plain = async id => (await tasksOf(id)).map(({ id: _, project_id, component_id, updated_at, ...x }) => x);
  assert.deepEqual(await plain(second.project.id), (await plain(first.id)).map(x => ({ ...x, ...({ First: { planned_due: '2025-01-09' }, A: { planned_start: '2025-01-05', planned_due: '2025-01-09' }, B: { planned_start: '2025-01-12', planned_due: '2025-01-16' } })[x.title_en] })));
  assert.deepEqual([second.project.status, second.project.due_date], ['planning', '2025-02-27']);
  assert.equal((await root.post(`/projects/${second.project.id}/groups`, { name_ar: 'x', name_en: 'x' })).status, 201);
});

test('an empty project, and one without a start: the earliest planned date counts as its start', async () => {
  const p = (await root.post('/projects', { code: 'BARE', name_ar: 'x', name_en: 'x', due_date: '2025-06-01' })).data, url = '/projects/' + p.id;
  const none = await made(p.id, { start_date: '2026-03-01' });
  assert.deepEqual([none.copied.tasks, none.project.start_date, none.project.due_date], [0, '2026-03-01', null]);
  const g = (await root.post(url + '/groups', { name_ar: 'x', name_en: 'x' })).data, c = (await root.post(url + '/components', { name_ar: 'x', name_en: 'x', group_id: g.id })).data;
  for (const [title_en, f] of [['undated', {}], ['late', { planned_start: '2025-05-18', planned_due: '2025-05-20' }], ['early', { planned_due: '2025-05-11' }]]) assert.equal((await root.post(url + '/tasks', { title_ar: 'x', title_en, component_id: c.id, ...f })).status, 201);
  const q = await made(p.id, { start_date: '2026-03-01' });
  assert.deepEqual((await tasksOf(q.project.id)).map(x => [x.title_en, x.planned_start, x.planned_due]), [['undated', null, null], ['late', '2026-03-08', '2026-03-10'], ['early', null, '2026-03-01']]);
  assert.equal(q.project.due_date, '2026-03-22');
});

test('dates: lengths in working days and the order stay, over weekends and holidays, to both sides', async () => {
  const { dateShift } = await import('../src/services/copy.js');
  // Friday and Saturday off; holidays in the old and in the new time
  const c = cal.makeCalendar({ weekend: [5, 6], holidays: ['2025-01-14', '2025-01-15', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-22'] });
  const s = dateShift(c, '2025-01-05', '2026-03-01'), at = (start, due) => Object.values(s({ start, due }));
  assert.deepEqual(at('2025-01-05', '2025-01-05'), ['2026-03-01', '2026-03-01']);
  assert.deepEqual(at('2025-01-06', '2025-01-08'), ['2026-03-05', '2026-03-09']);             // 3 days, now around three holidays and a weekend
  assert.deepEqual(at('2025-01-13', '2025-01-16'), ['2026-03-12', '2026-03-15']);             // 2 days: the holidays of then were not worked
  assert.deepEqual(at('2025-01-10', '2025-01-12'), ['2026-03-11', '2026-03-11']);             // planned to start on a Friday: one working day
  assert.deepEqual(at('2025-01-10', '2025-01-11'), ['2026-03-11', '2026-03-11']);             // nothing but days off
  assert.deepEqual(at('2024-12-31', '2025-01-02'), ['2026-02-24', '2026-02-26']);             // before the start of the project
  assert.deepEqual([at(null, null), at('2025-01-05', null), at(null, '2025-01-10')], [[null, null], ['2026-03-01', null], [null, '2026-03-10']]);
  // a start on a day off, old or new: the first working day after it, and nothing of the project comes before it
  const off = dateShift(c, '2025-01-03', '2026-03-06');
  assert.deepEqual([off({ start: '2025-01-03', due: '2025-01-05' }), off({ start: null, due: '2025-01-03' })], [{ start: '2026-03-08', due: '2026-03-08' }, { start: null, due: '2026-03-08' }]);

  // many: against the calendar itself, also backwards in time and with one day off in the week
  let seed = 7; const rnd = k => (seed = (seed * 48271) % 2147483647) % k;
  for (const [weekend, from, to] of [[[5, 6], '2025-01-04', '2027-06-18'], [[0], '2027-05-05', '2024-02-29'], [[], '2025-01-01', '2025-01-02'], [[1, 2, 3, 4, 5, 6], '2025-01-01', '2026-01-01']]) {
    const k = cal.makeCalendar({ weekend, holidays: Array.from({ length: 60 }, () => cal.addDays('2024-01-01', rnd(1500))) }), move = dateShift(k, from, to);
    const list = Array.from({ length: 300 }, () => { const start = cal.addDays(from, rnd(400) - 60), due = cal.addDays(start, rnd(40)); return { start, due, ...Object.fromEntries(Object.entries(move({ start, due })).map(([x, v]) => ['new_' + x, v])) }; });
    for (const x of list) {
      assert.ok(k.isWorking(x.new_start) && k.isWorking(x.new_due), JSON.stringify(x));
      if (x.start >= from) { assert.equal(k.count(x.new_start, x.new_due), Math.max(1, k.count(x.start, x.due)), JSON.stringify(x)); assert.ok(x.new_start >= to); }
      for (const y of list) {
        if (x.start <= y.start) assert.ok(x.new_start <= y.new_start);
        if (k.count(x.start, x.due) && x.due < y.start) assert.ok(x.new_due < y.new_start, 'what came after another still does');
      }
    }
  }
});

test('5000 tasks in a few seconds, while the source goes on', { timeout: 60_000 }, async () => {
  const p = (await root.post('/projects', { code: 'BIG', name_ar: 'x', name_en: 'x', start_date: '2025-01-05' })).data, N = 5000;
  await t.pool.query(`INSERT INTO project_members VALUES ($1, $2, 'member')`, [p.id, who.member.id]);
  await t.pool.query(`INSERT INTO groups(project_id, name_ar, name_en) SELECT $1, 'g', 'g' FROM generate_series(1, 10)`, [p.id]);
  await t.pool.query(`INSERT INTO components(project_id, group_id, name_ar, name_en) SELECT $1, id, 'c', 'c' FROM groups, generate_series(1, 10) WHERE project_id = $1`, [p.id]);
  await t.pool.query(`INSERT INTO labels(project_id, name) SELECT $1, 'l' || i FROM generate_series(1, 30) i`, [p.id]);
  for (let i = 0; i < 10; i++) await t.pool.query(`INSERT INTO tasks(project_id, component_id, title_ar, title_en, description, planned_start, planned_due, assignee_id)
    SELECT $1, (SELECT min(id) FROM components WHERE project_id = $1) + i % 100, 'مهمة', 't' || i, repeat('text ', 60), date '2025-01-05' + i % 700, date '2025-01-05' + i % 700 + i % 11, $2 FROM generate_series($3::int + 1, $3 + $4) i`, [p.id, who.member.id, i * N / 10, N / 10]);
  await t.pool.query(`INSERT INTO task_labels SELECT $1, t.id, l.id FROM tasks t JOIN labels l USING (project_id) WHERE t.project_id = $1 AND (t.number + l.id) % 15 = 0`, [p.id]);
  await t.pool.query(`INSERT INTO checklist_items(project_id, task_id, text) SELECT $1, id, 'i' FROM tasks, generate_series(1, 3) WHERE project_id = $1`, [p.id]);
  await t.pool.query(`INSERT INTO task_dependencies SELECT $1, a.id, b.id FROM tasks a JOIN tasks b ON b.project_id = a.project_id AND b.number = a.number - 1 WHERE a.project_id = $1`, [p.id]);
  const edited = (await one('SELECT id FROM tasks WHERE project_id = $1 AND number = 9', p.id)).id, began = performance.now();
  let done = false, slowest = 0;
  const running = copy(p.id, { start_date: '2026-03-01', members: true, assignees: true }).finally(() => { done = true; });
  for (let i = 1; !done; i++) { const from = performance.now(); assert.equal((await root.patch(`/projects/${p.id}/tasks/${edited}`, { title_en: 'edit ' + i, version: i })).status, 200); slowest = Math.max(slowest, performance.now() - from); }
  const r = await running, ms = performance.now() - began;
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.copied, { groups: 10, components: 100, tasks: N, dependencies: N - 1, members: 1, assigned: N, copied_labels: 30, board_columns: 0, checklist_items: 3 * N, milestones: 0 });
  const s = await one(`SELECT count(DISTINCT number)::int AS n, max(number) AS last, count(*) FILTER (WHERE extract(dow FROM planned_start) IN (5, 6) OR extract(dow FROM planned_due) IN (5, 6))::int AS off, min(planned_start) AS first FROM tasks WHERE project_id = $1`, r.data.project.id);
  assert.deepEqual(s, { n: N, last: N, off: 0, first: '2026-03-01' });
  console.log(`# copied ${N} tasks in ${Math.round(ms)} ms; slowest edit of the source meanwhile ${Math.round(slowest)} ms`);
  assert.ok(ms < 8000, ms + ' ms');
});

test('a new task with its checklist: one change, in order, unticked; refused as a whole', async () => {
  const url = src.url + '/tasks', body = { title_ar: 'نسخة', title_en: 'B (copy)', component_id: src.c2.id };
  const r = await root.post(url, { ...body, checklist: ['one', ' two ', 'one'], labels: [src.red.id], depends_on: [src.a.id] });
  assert.equal(r.status, 201);
  const items = (await root.get(`${url}/${r.data.id}/checklist`)).data.items;
  assert.deepEqual(items.map(i => [i.text, i.done_at]), [['one', null], ['two', null], ['one', null]]);
  assert.deepEqual((await one(`SELECT new_value FROM audit_log WHERE entity = 'task' AND action = 'create' AND entity_id = $1`, r.data.id)).new_value.checklist, ['one', 'two', 'one']);
  assert.equal((await root.post(`${url}/${r.data.id}/checklist`, { text: 'after' })).status, 201);
  assert.equal((await root.get(`${url}/${r.data.id}/checklist`)).data.items.at(-1).text, 'after');
  const before = (await counts(src.id)).tasks;
  for (const [checklist, status, error] of [[Array(101).fill('x'), 409, 'checklist_full'], [[' '], 400, 'field_required'], [['x'.repeat(301)], 400, 'field_too_long'], [[5], 400, 'invalid_field'], ['x', 400, 'invalid_field']]) {
    const x = await root.post(url, { ...body, checklist });
    assert.deepEqual([x.status, x.data.error], [status, error]);
  }
  assert.equal((await counts(src.id)).tasks, before);
  assert.equal((await root.post(url, { ...body, checklist: [] })).status, 201);
  assert.equal((await root.patch(`${url}/${r.data.id}`, { checklist: ['x'], version: 1 })).data.error, 'unknown_field');
  assert.equal((await root.post(src.url + '/groups', { name_ar: 'x', name_en: 'x', checklist: ['x'] })).data.error, 'unknown_field');
  assert.equal((await who.member.post(url, { ...body, checklist: ['x'] })).status, 403);
  // approvals are for changes: a manager who may edit the structure creates at once
  assert.equal((await who.manager.post(url, { ...body, checklist: ['x'] })).status, 201);
});
