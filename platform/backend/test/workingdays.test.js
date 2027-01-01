// Working days per project and per person in a project: every layer, every page that counts with them, and who may change them.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { shiftTasks, stampOf } from '../src/services/shift.js';
import { addDays, makeCalendar } from '../src/services/workdays.js';
import { start } from './helper.js';

let t, C, S, N, today;
const c = {}, id = {};
const ok = r => { assert.ok(r.status < 300, JSON.stringify(r.data)); return r.data; };
const isErr = (r, status, error) => assert.deepEqual([r.status, r.data.error], [status, error], JSON.stringify(r.data));
const sql = async (q, p) => (await t.pool.query(q, p)).rows;
let seed = 7;
const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
const D = n => addDays(today, n), dow = d => new Date(d + 'T00:00:00Z').getUTCDay();

async function project(code, people = {}) {
  const p = ok(await c.root.post('/projects', { code, name_ar: 'م ' + code, name_en: 'P ' + code, status: 'active', start_date: D(-90), due_date: D(90) })), url = '/projects/' + p.id;
  for (const [u, role] of Object.entries(people)) ok(await c.root.post(url + '/members', { user_id: id[u], role }));
  const g = ok(await c.root.post(url + '/groups', { name_ar: 'م', name_en: 'G' })), comp = ok(await c.root.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id }));
  return { id: p.id, url, comp: comp.id };
}
const task = async (p, x = {}) => ok(await c.root.post(p.url + '/tasks', { title_ar: 'مهمة', title_en: 'T', component_id: p.comp, ...x }));
// open and finished tasks around today, with and without dates and people
async function someTasks(p, who, n = 60) {
  for (let i = 0; i < n; i++) {
    const s = rnd(80) - 60, e = s + rnd(25), done = rnd(6) === 0, person = [null, ...who][rnd(who.length + 1)];
    await sql(`INSERT INTO tasks(project_id, component_id, title_ar, title_en, planned_start, planned_due, assignee_id, percent, actual_start, actual_done) VALUES ($1,$2,'م','t',$3,$4,$5,$6,$7,$8)`,
      [p.id, p.comp, rnd(4) ? D(s) : null, rnd(8) ? D(e) : null, person && id[person], done ? 100 : rnd(90), D(-60), done ? D(-rnd(40)) : null]);
  }
}
const week = (p, weekend, who = 'root') => c[who].put(p.url + '/working-days', { weekend });
const agree = (p, u, weekend, who = 'root') => c[who].put(`${p.url}/members/${id[u]}/working-days`, { weekend });
const except = (p, works, from, to = from, who = 'root') => c[who].post(p.url + '/working-days/days', { works, from, to, ...(works ? {} : { name_ar: 'عطلة', name_en: 'Day off' }) });
const states = list => Object.fromEntries(Object.entries(Object.groupBy(list, x => x.schedule.state)).map(([k, v]) => [k, v.length]));

before(async () => {
  t = await start();
  C = await import('../src/services/calendar.js'); S = await import('../src/services/schedule.js'); N = await import('../src/services/notifications.js');
  today = C.today();
  for (const u of ['root', 'mgr', 'ali', 'sami', 'huda', 'obs', 'client1', 'stranger']) { id[u] = await t.addUser(u, { admin: u === 'root' }); c[u] = await t.signIn(u); }
  ok(await c.root.post('/calendar/holidays', { from: D(-9), to: D(-7), name_ar: 'عيد', name_en: 'Eid' }));
});
after(() => t.stop());

test('a calendar with worked days counts like one that looks at every day', () => {
  for (let i = 0; i < 300; i++) {
    const some = n => Array.from({ length: rnd(n) }, () => addDays('2026-01-01', rnd(120)));
    const d = { weekend: [[5, 6], [], [0], [0, 1, 2, 3, 4, 5], [6]][rnd(5)], holidays: some(12), worked: some(12) }, k = makeCalendar(d);
    const naive = x => d.worked.includes(x) || (!d.weekend.includes(dow(x)) && !d.holidays.includes(x));
    const a = addDays('2026-01-01', rnd(120)), b = addDays(a, rnd(60) - 5);
    let n = 0; for (let x = a; x <= b; x = addDays(x, 1)) if (naive(x)) n++;
    assert.equal(k.count(a, b), n);
    assert.equal(k.isWorking(a), naive(a));
    let last = a; while (!naive(last)) last = addDays(last, -1);
    assert.equal(k.lastWorkingDay(a), last);
    let next = a; for (let m = 3; m;) { next = addDays(next, 1); if (naive(next)) m--; }
    assert.equal(k.after(a, 3), next);
  }
});

// what a task's calendar is, worked out in the plainest way from what is stored
async function expected(p, person) {
  const one = async (q, v) => (await sql(q, v))[0]?.weekend;
  const weekend = await one('SELECT weekend FROM project_members WHERE project_id = $1 AND user_id = $2', [p.id, person]) ?? await one('SELECT weekend FROM project_weeks WHERE project_id = $1', [p.id]) ?? await one('SELECT weekend FROM calendar');
  const days = await sql('SELECT day, works FROM project_days WHERE project_id = $1', [p.id]);
  return makeCalendar({ weekend, holidays: [...(await sql('SELECT day FROM holidays')).map(h => h.day), ...days.filter(d => !d.works).map(d => d.day)], worked: days.filter(d => d.works).map(d => d.day) });
}
// every page of the project gives each task the state of its own calendar
async function allAgree(p, people = ['mgr', 'ali', 'sami']) {
  const cals = new Map(); for (const u of [null, ...Object.values(id)]) cals.set(u, await expected(p, u));
  const { tasks } = ok(await c.mgr.get(p.url + '/tasks?limit=200')), own = new Map();
  for (const x of tasks) { const s = S.taskSchedule(x, cals.get(x.assignee_id), today); assert.deepEqual(x.schedule, s, JSON.stringify(x)); own.set(x.id, s); }
  const late = tasks.filter(x => x.schedule.state === 'overdue').length, count = states(tasks);
  const plan = ok(await c.mgr.get(p.url + '/plan')), schedule = ok(await c.mgr.get(p.url + '/schedule')), report = ok(await c.mgr.get(p.url + '/report'));
  for (const x of plan.tasks) assert.deepEqual(x.schedule, own.get(x.id));
  for (const x of report.tasks) assert.deepEqual(x.schedule, own.get(x.id));
  assert.deepEqual([schedule.counts, report.schedule.counts], [count, count]);
  for (const s of ['overdue', 'at_risk']) assert.equal(ok(await c.mgr.get(`${p.url}/tasks?schedule=${s}`)).total, count[s] ?? 0);
  const board = ok(await c.mgr.get('/dashboard')).projects.find(x => x.id === p.id);
  assert.deepEqual([board.overdue, board.at_risk, board.forecast, board.late, board.planned_now], [late, count.at_risk ?? 0, schedule.forecast, schedule.late, schedule.planned_now]);
  assert.equal(ok(await c.mgr.get('/projects')).projects.find(x => x.id === p.id).overdue, late);
  for (const u of people) for (const x of ok(await c[u].get('/me/tasks')).tasks.filter(x => x.project_id === p.id)) assert.deepEqual(x.schedule, own.get(x.id));
  const k = cals.get(null), { milestones } = plan;
  for (const m of milestones) assert.deepEqual(m.schedule, S.milestoneSchedule(m, k, today));
  assert.deepEqual(schedule.milestones.map(m => m.schedule), milestones.map(m => m.schedule));
  // the alerts of this hour
  await sql('DELETE FROM notifications'); await N.dailyWork();
  const told = await sql(`SELECT kind, entity_id FROM notifications WHERE project_id = $1 AND kind IN ('overdue', 'due_soon') ORDER BY 2`, [p.id]);
  assert.deepEqual(told.map(r => [r.kind, r.entity_id]), tasks.filter(x => x.assignee_id && x.percent < 100 && x.planned_due && (x.schedule.late || x.schedule.remaining <= S.SOON)).map(x => [x.schedule.late ? 'overdue' : 'due_soon', x.id]).sort((a, b) => a[1] - b[1]));
  return { tasks, plan, schedule };
}

test('nothing set: every figure is that of the organisation\'s calendar', async () => {
  const p = await project('NONE', { mgr: 'manager', ali: 'member', sami: 'member' });
  await someTasks(p, ['mgr', 'ali', 'sami']);
  const { tasks, plan } = await allAgree(p), org = await C.loadCalendar(t.pool);
  for (const x of tasks) { assert.deepEqual(x.schedule, S.taskSchedule(x, org, today)); assert.ok(!('days_off' in x)); }
  assert.deepEqual([plan.weekend, plan.holidays.length, plan.worked, plan.people_off], [[5, 6], 3, [], {}]);
  assert.deepEqual(ok(await c.ali.get(p.url + '/working-days')), { organisation: [5, 6], weekend: null, days: [] });
  const cals = await C.loadCalendars(t.pool, [p.id]);
  assert.equal(cals.whose(p.id, id.ali), null);
});

test('every layer, on every page: the week of the project, both kinds of exceptions, and the week of a person', async () => {
  const p = await project('ALL', { mgr: 'manager', ali: 'member', sami: 'member' });
  await someTasks(p, ['mgr', 'ali', 'sami']);
  for (const n of [-20, -4, 1, 4, 9]) ok(await c.root.post(p.url + '/milestones', { name_ar: 'م', name_en: 'M', due_date: D(n) }));
  const seen = [];
  const step = async () => { const { tasks, schedule } = await allAgree(p); seen.push(JSON.stringify(tasks.map(x => x.schedule))); return { tasks, schedule }; };
  await step();
  ok(await week(p, [0, 6])); await step();
  ok(await except(p, true, D(-9), D(-8))); await step();                     // two days of the holiday are worked
  ok(await except(p, false, D(-5), D(-3))); await step();                    // three days more are off
  ok(await agree(p, 'ali', [1, 2, 3, 4, 5])); await step();
  ok(await agree(p, 'sami', [])); const { tasks } = await step();
  assert.equal(new Set(seen).size, seen.length, 'each of them changed something');
  const off = u => tasks.find(x => x.assignee_id === (u && id[u])).days_off;
  assert.deepEqual([off(null), off('mgr'), off('ali'), off('sami')], [{ by: 'project', weekend: [0, 6] }, { by: 'project', weekend: [0, 6] }, { by: 'person', weekend: [1, 2, 3, 4, 5] }, { by: 'person', weekend: [] }]);
  const plan = ok(await c.ali.get(p.url + '/plan'));
  assert.deepEqual([plan.weekend, plan.worked, plan.people_off], [[0, 6], [D(-9), D(-8)], { [id.ali]: [1, 2, 3, 4, 5], [id.sami]: [] }]);
  const k = (await C.loadCalendars(t.pool, [p.id])).of(p.id, id.sami);
  assert.deepEqual([k.isWorking(D(-7)), k.isWorking(D(-8)), k.isWorking(D(-4))], [false, true, false], 'holidays and dated exceptions hold for a person without weekly days off');
  // and back: what was set leaves nothing behind
  ok(await week(p, null)); ok(await agree(p, 'ali', null)); ok(await agree(p, 'sami', null));
  for (const d of ok(await c.mgr.get(p.url + '/working-days')).days) ok(await c.root.del(p.url + '/working-days/days/' + d.day));
  await step();
  assert.equal(seen.at(-1), seen[0]);
});

test('overdue counts equal the states of the tasks, for many projects at once', async () => {
  const { overdueCounts, schedulesOf } = await import('../src/services/structure.js'), list = [];
  for (let i = 0; i < 6; i++) {
    const p = await project('OC' + i, { mgr: 'manager', ali: 'member', sami: 'member', huda: 'member' });
    await someTasks(p, ['mgr', 'ali', 'sami', 'huda'], 40);
    const any = () => [0, 1, 2, 3, 4, 5, 6].filter(() => rnd(3) === 0).slice(0, 6);
    if (i) ok(await week(p, any()));
    for (const u of ['ali', 'sami']) if (rnd(3)) ok(await agree(p, u, any()));
    for (let n = 0; n < 8; n++) await sql(`INSERT INTO project_days VALUES ($1, $2, $3, $4, $4) ON CONFLICT DO NOTHING`, [p.id, D(-rnd(12)), !(n % 2), n % 2 ? 'x' : null]);
    list.push(p);
  }
  const all = await sql('SELECT id, start_date, due_date FROM projects WHERE id = ANY($1)', [list.map(p => p.id)]);
  let queries = 0;
  const db = { query: (...a) => { queries++; return t.pool.query(...a); } };
  const late = await overdueCounts(db, all.map(p => p.id)), used = queries, s = await schedulesOf(t.pool, all);
  assert.ok([...late.values()].some(n => n > 0));
  for (const p of all) assert.equal(late.get(p.id) ?? 0, s.get(p.id).counts.overdue ?? 0);
  queries = 0; await overdueCounts(db, [all[0].id]);
  assert.equal(queries, used, 'as many statements for one project as for six');
  for (const p of list) await allAgree(p, ['ali', 'sami', 'huda']);
});

test('one person, two projects, two agreements; the day is counted in each by its own', async () => {
  const a = await project('TWO1', { mgr: 'manager', huda: 'member' }), b = await project('TWO2', { mgr: 'manager', huda: 'member' });
  const d = dow(today), other = [0, 1, 2, 3, 4, 5, 6].filter(n => n !== d);
  ok(await agree(a, 'huda', [d])); ok(await agree(b, 'huda', other));
  for (const p of [a, b]) await task(p, { assignee_id: id.huda, planned_due: D(-1) });
  const mine = ok(await c.huda.get('/me/tasks')).tasks, at = p => mine.find(x => x.project_id === p.id).schedule.state;
  assert.deepEqual([at(a), at(b)], ['at_risk', 'overdue'], 'today is off in the first and the only working day in the second');
  // together: she is at work every day, as each day is worked in one of them; a holiday only where a project works on it
  const of = async () => (await C.calendarsOfPeople(t.pool, [id.huda])).get(id.huda);
  const days = Array.from({ length: 40 }, (_, i) => D(i - 20)), eid = [D(-9), D(-8), D(-7)];
  // her earlier projects are at work too; they would add their days
  await sql(`UPDATE projects SET status = 'on_hold' WHERE code LIKE 'OC%'`);
  let k = await of(); for (const x of days) assert.equal(k.isWorking(x), !eid.includes(x), x);
  ok(await except(b, true, D(-8))); k = await of();
  assert.deepEqual(eid.map(k.isWorking), [false, true, false]);
  ok(await c.root.patch(a.url, { status: 'on_hold' })); k = await of();
  for (const x of days) assert.equal(k.isWorking(x), x === D(-8) || (!other.includes(dow(x)) && !eid.includes(x)), x);
  ok(await c.root.patch(`${b.url}/members/${id.huda}`, { role: 'observer' }));
  const org = await C.loadCalendar(t.pool), all = await C.calendarsOfPeople(t.pool, [id.huda, id.stranger, 999999]);
  for (const u of [id.huda, id.stranger, 999999]) for (const x of days) assert.equal(all.get(u).isWorking(x), org.isWorking(x), 'without a project at work');
  await sql(`UPDATE projects SET status = 'active' WHERE code LIKE 'OC%'`);
  const both = (await C.calendarsOfPeople(t.pool, [id.ali])).get(id.ali), rows = await sql(`SELECT m.project_id FROM project_members m JOIN projects p ON p.id = m.project_id WHERE m.user_id = $1 AND p.status = 'active'`, [id.ali]);
  const each = await Promise.all(rows.map(r => expected({ id: r.project_id }, id.ali)));
  for (const x of days) assert.equal(both.isWorking(x), each.some(e => e.isWorking(x)), x);
  for (let i = 0; i < 40; i++) { const x = days[rnd(20)], y = days[20 + rnd(20)]; assert.equal(both.count(x, y), days.filter(z => z >= x && z <= y && both.isWorking(z)).length); }
});

test('dragging keeps the working days of each task in its own calendar, in the browser as on the server', async () => {
  const p = await project('DRAG', { mgr: 'manager', ali: 'member', sami: 'member' }), J = n => `2030-01-${String(n).padStart(2, '0')}`;        // the 6th is a Sunday
  ok(await agree(p, 'ali', [0, 6])); ok(await except(p, true, J(18))); ok(await except(p, false, J(15)));                // Friday the 18th is worked
  const a = await task(p, { assignee_id: id.ali, planned_start: J(7), planned_due: J(11) });                              // five days, Friday too
  const b = await task(p, { assignee_id: id.sami, planned_start: J(13), planned_due: J(14), depends_on: [a.id] }), d = await task(p, { assignee_id: id.ali, planned_due: J(14), depends_on: [b.id] });
  const plan = ok(await c.mgr.get(p.url + '/plan'));
  // as components/ganttDrag.js makes them
  const cals = new Map(Object.entries(plan.people_off).map(([u, weekend]) => [Number(u), makeCalendar({ ...plan, weekend })])), base = makeCalendar(plan), calOf = x => cals.get(x.assignee_id) ?? base;
  const to = { planned_start: J(14), planned_due: calOf(a).after(J(14), calOf(a).count(J(7), J(11)) - 1) };
  assert.equal(to.planned_due, J(21), 'the 15th is off for everybody, the 18th worked, the 19th and 20th off for ali');
  const list = shiftTasks(plan, calOf, a.id, to, true), send = stamp => c.mgr.post(p.url + '/tasks/shift', { task_id: a.id, version: a.version, ...to, followers: true, stamp });
  assert.deepEqual(list.slice(1).map(x => [x.id, x.planned_start, x.planned_due]), [[b.id, J(22), J(23)], [d.id, null, J(23)]]);
  isErr(await send(stampOf(shiftTasks(plan, base, a.id, { ...to, planned_due: J(20) }, true))), 409, 'plan_changed');
  ok(await agree(p, 'sami', [2]));                                                                                       // Tuesdays: the 22nd
  isErr(await send(stampOf(list)), 409, 'plan_changed');
  ok(await agree(p, 'sami', null));
  assert.equal(ok(await send(stampOf(list))).changed, 3);
  const now = ok(await c.mgr.get(p.url + '/plan')).tasks;
  assert.deepEqual([a, b, d].map(x => now.find(z => z.id === x.id).planned_due), [J(21), J(23), J(23)]);
  // the critical path counts in the days of the project
  const { criticalPath } = await import('../src/services/critical.js'), path = criticalPath(now, plan.dependencies, base, today);
  const again = ok(await c.mgr.get(p.url + '/plan'));
  assert.equal(again.critical_path.end, path.end);
  for (const z of again.tasks) assert.deepEqual(z.path, path.tasks.get(z.id) ?? null);
});

test('who may: project.manage changes, task.view sees, clients and outsiders neither; archived is read-only', async () => {
  const p = await project('WHO', { mgr: 'manager', ali: 'member', obs: 'observer', client1: 'client' });
  for (const u of ['ali', 'obs', 'client1']) for (const r of [await week(p, [5], u), await except(p, false, D(5), D(5), u), await c[u].del(p.url + '/working-days/days/' + D(5)), await agree(p, 'ali', [5], u)]) isErr(r, 403, 'forbidden');
  for (const r of [await c.stranger.get(p.url + '/working-days'), await week(p, [5], 'stranger'), await agree(p, 'ali', [5], 'stranger')]) isErr(r, 404, 'project_not_found');
  ok(await week(p, [5], 'mgr')); ok(await except(p, false, D(5), D(6), 'mgr')); ok(await agree(p, 'ali', [5, 4], 'mgr'));
  for (const u of ['ali', 'obs', 'mgr']) assert.deepEqual([ok(await c[u].get(p.url + '/working-days')).weekend, ok(await c[u].get(p.url + '/members')).weekend, ok(await c[u].get(p.url + '/members')).members.find(m => m.user_id === id.ali).weekend], [[5], [5], [4, 5]]);
  isErr(await c.client1.get(p.url + '/working-days'), 403, 'forbidden');
  for (const path of [p.url, '/projects']) assert.ok(!/weekend|works/.test(JSON.stringify(ok(await c.client1.get(path)))), path);
  // only the administrator's page says how many projects differ
  assert.ok(ok(await c.root.get('/calendar')).own_days >= 1);
  assert.ok(!('own_days' in ok(await c.mgr.get('/calendar'))));
  ok(await c.root.patch(p.url, { status: 'archived' }));
  for (const r of [await week(p, null), await except(p, false, D(9)), await c.root.del(p.url + '/working-days/days/' + D(5)), await agree(p, 'ali', null)]) isErr(r, 409, 'project_archived');
  assert.deepEqual(ok(await c.ali.get(p.url + '/working-days')).days.map(d => [d.day, d.works, d.name_en]), [[D(5), false, 'Day off'], [D(6), false, 'Day off']]);
});

test('what is refused, and what the audit trail says', async () => {
  const p = await project('BAD', { mgr: 'manager', ali: 'member', obs: 'observer' }), q = await project('BAD2', { sami: 'member' }), days = p.url + '/working-days/days', names = { name_ar: 'ي', name_en: 'D' };
  for (const weekend of [[0, 1, 2, 3, 4, 5, 6], [7], [-1], ['5'], '5', 5, {}]) { isErr(await week(p, weekend), 400, 'invalid_field'); isErr(await agree(p, 'ali', weekend), 400, 'invalid_field'); }
  isErr(await c.root.put(p.url + '/working-days', {}), 400, 'field_required');
  isErr(await c.root.put(p.url + '/working-days', { weekend: [1], x: 1 }), 400, 'unknown_field');
  isErr(await agree(p, 'sami', [1]), 404, 'member_not_found');
  isErr(await agree(p, 'obs', [1]), 409, 'agreed_not_worker');
  for (const [body, error] of [[{ works: false, from: D(1), to: D(1) }, 'field_required'], [{ works: false, from: D(1), to: D(1), name_ar: 'x' }, 'field_required'], [{ works: true, from: D(1), to: D(1), ...names }, 'invalid_field'],
    [{ works: false, from: D(2), to: D(1), ...names }, 'invalid_holiday_range'], [{ works: false, from: D(1), to: D(32), ...names }, 'invalid_holiday_range'], [{ works: 1, from: D(1), to: D(1) }, 'invalid_field'], [{ from: D(1), to: D(1) }, 'field_required'], [{ works: false, from: '2026-02-30', to: D(1), ...names }, 'invalid_field']]) isErr(await c.root.post(days, body), 400, error);
  const thursday = D((4 - dow(today) + 7) % 7 + 7);
  isErr(await except(p, true, thursday), 409, 'already_working');
  ok(await except(p, true, addDays(thursday, 1))); ok(await except(q, true, addDays(thursday, 1)));
  isErr(await except(p, false, thursday, addDays(thursday, 2)), 409, 'day_exists');
  assert.equal(ok(await c.root.get(p.url + '/working-days')).days.length, 1, 'all of them or none');
  isErr(await c.root.del(days + '/' + thursday), 404, 'not_found');
  ok(await except(p, true, D(-9)));
  assert.deepEqual(ok(await c.mgr.get(p.url + '/working-days')).days.map(d => d.holiday_en), ['Eid', null], 'which holiday it is that they work on');
  ok(await c.root.del(days + '/' + addDays(thursday, 1)));
  assert.equal(ok(await c.root.get(q.url + '/working-days')).days.length, 1, 'that of another project stays');
  ok(await week(p, [6, 5, 5])); ok(await week(p, [5, 6])); ok(await week(p, null)); ok(await agree(p, 'ali', [3])); ok(await agree(p, 'ali', null));
  const log = ok(await c.mgr.get(p.url + '/audit')).rows.slice(0, 7).map(r => [r.action, r.entity, r.label, r.old_value, r.new_value]);
  assert.deepEqual(log, [['update', 'member', 'ali', { agreed_weekend: [3] }, { agreed_weekend: null }], ['update', 'member', 'ali', { agreed_weekend: null }, { agreed_weekend: [3] }],
    ['update', 'calendar', 'م BAD', { weekend: [5, 6] }, { weekend: null }], ['update', 'calendar', 'م BAD', { weekend: null }, { weekend: [5, 6] }],
    ['remove', 'worked_day', addDays(thursday, 1), { day: addDays(thursday, 1) }, null], ['create', 'worked_day', D(-9), null, { from: D(-9), to: D(-9) }], ['create', 'worked_day', addDays(thursday, 1), null, { from: addDays(thursday, 1), to: addDays(thursday, 1) }]]);
  for (const s of [`INSERT INTO project_weeks VALUES (${p.id}, '{0,1,2,3,4,5,6}')`, `INSERT INTO project_weeks VALUES (${p.id}, '{9}')`, `UPDATE project_members SET weekend = '{0,1,2,3,4,5,6}'`,
    `INSERT INTO project_days VALUES (${p.id}, '2030-01-01', true, 'x', 'x')`, `INSERT INTO project_days VALUES (${p.id}, '2030-01-01', false, 'x', NULL)`]) await assert.rejects(sql(s), /check constraint/, s);
  // at the same time: one after the other, each with the value it really replaced
  const r = await Promise.all([[1], [2], [3], [4]].map(w => week(p, w)));
  assert.ok(r.every(x => x.status === 200));
  const four = ok(await c.mgr.get(p.url + '/audit')).rows.slice(0, 4).reverse();
  for (let i = 1; i < 4; i++) assert.deepEqual(four[i].old_value, four[i - 1].new_value);
});

test('an agreement ends with the membership; a copy takes the weeks along, but no dates', async () => {
  const p = await project('COPY', { mgr: 'manager', ali: 'member', sami: 'member' });
  ok(await week(p, [5])); ok(await agree(p, 'ali', [0, 6])); ok(await agree(p, 'sami', [2]));
  ok(await c.root.del(`${p.url}/members/${id.sami}`)); ok(await c.root.post(p.url + '/members', { user_id: id.sami, role: 'member' }));
  const agreed = async x => Object.fromEntries(ok(await c.root.get(x.url + '/members')).members.map(m => [m.username, m.weekend]));
  assert.deepEqual(await agreed(p), { mgr: null, ali: [0, 6], sami: null });
  // in January 2030, six days a week: Sat 5 to Thu 10 but for Tue 8 (off), and Friday the 11th is worked
  const J = n => `2030-01-${String(n).padStart(2, '0')}`;
  ok(await c.root.patch(p.url, { start_date: J(5), due_date: J(31) }));
  ok(await except(p, false, J(8))); ok(await except(p, true, J(11)));
  await task(p, { planned_start: J(5), planned_due: J(11) });
  const copy = async (code, x) => { const r = ok(await c.root.post(p.url + '/copy', { code, name_ar: 'ن', name_en: 'N', start_date: '2030-03-02', ...x })); return { ...r, url: '/projects/' + r.project.id }; };
  const a = await copy('COPY1', { members: true }), b = await copy('COPY2', {});
  assert.deepEqual(await agreed(a), { mgr: null, ali: [0, 6], sami: null });
  for (const x of [a, b]) {
    assert.deepEqual(ok(await c.root.get(x.url + '/working-days')), { organisation: [5, 6], weekend: [5], days: [] });
    const [y] = ok(await c.root.get(x.url + '/tasks')).tasks;
    assert.deepEqual([y.planned_start, y.planned_due], ['2030-03-02', '2030-03-07'], 'six working days there, six here');
  }
  const log = (await sql(`SELECT new_value FROM audit_log WHERE project_id = $1 ORDER BY seq`, [a.project.id])).map(r => r.new_value);
  assert.deepEqual([log[0].weekend, log[1].agreed_weeks], [[5], 1]);
  assert.ok(!('agreed_weeks' in a.copied));
});
