// The critical path: small networks worked out by hand, random ones against a slow reference, and the plan route.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ar, en } from '../../frontend/src/i18n/task/critical.js';
import { start } from './helper.js';

let t, mgr, viewer, url, comp, addDays, makeCalendar, criticalPath, cal;
// March 2026: the 1st is a Sunday; Friday and Saturday are off (6, 7, 13, 14, …)
const D = n => '2026-03-' + String(n).padStart(2, '0');
const T = (id, from, to, extra) => ({ id, percent: 0, planned_start: from && D(from), planned_due: to && D(to), actual_done: null, ...extra });
const run = (tasks, deps, day = D(1), c = cal) => criticalPath(tasks, deps.map(([task_id, depends_on_id]) => ({ task_id, depends_on_id })), c, day);
const slack = r => Object.fromEntries([...r.tasks].map(([id, x]) => [id, x.slack]));
const ends = r => Object.fromEntries([...r.tasks].map(([id, x]) => [id, x.end]));
const links = r => [...r.links].map(d => `${d.depends_on_id}>${d.task_id}`).sort();

test('a diamond: the longer side is critical, the shorter one has the difference', () => {
  // A 1–2, B 3 days, C 1 day, D 1 day: A 1–2, B 3–5, C 3, D on Sunday the 8th
  const r = run([T('A', 1, 2), T('B', 3, 5), T('C', 3, 3), T('D', 8, 8)], [['B', 'A'], ['C', 'A'], ['D', 'B'], ['D', 'C']]);
  assert.deepEqual([r.end, r.critical, r.undated], [D(8), 3, 0]);
  assert.deepEqual(slack(r), { A: 0, B: 0, C: 2, D: 0 });
  assert.deepEqual([r.tasks.get('A').critical, r.tasks.get('C').critical], [true, false]);
  assert.deepEqual(links(r), ['A>B', 'B>D']);
});

test('chains apart from each other: slack is measured against the end of the whole project', () => {
  const r = run([T('A', 1, 2), T('B', 3, 4), T('X', 1, 3), T('Y', 4, 10)], [['B', 'A'], ['Y', 'X']]);
  // Y: 4, 5, 8, 9, 10; B ends on the 4th, and 5, 8, 9, 10 are left
  assert.deepEqual([r.end, slack(r)], [D(10), { A: 4, B: 4, X: 0, Y: 0 }]);
});

test('a weekend and a holiday in the middle are not work, and a planned start inside them waits', () => {
  // A 4–5 (2 days). B is planned 5–8 (Thursday, Sunday: 2 days) but can start on the 8th only: 8, 9
  const net = [T('A', 4, 5), T('B', 5, 8)];
  assert.deepEqual(ends(run(net, [['B', 'A']])), { A: D(5), B: D(9) });
  const holiday = makeCalendar({ weekend: [5, 6], holidays: [D(8)] });       // now B is 1 day long, on the 9th
  assert.deepEqual(ends(run(net, [['B', 'A']], D(1), holiday)), { A: D(5), B: D(9) });
  // all of it on days off counts as one day: the next working day; only a due date on a day off: the working day before
  assert.deepEqual(ends(run([T('A', 6, 7), T('B', null, 7)], [])), { A: D(8), B: D(5) });
});

test('a late task ends today at the earliest and pushes what follows', () => {
  const net = [T('A', 1, 2), T('B', 3, 4), T('C', 1, 11)], deps = [['B', 'A']];
  assert.deepEqual(slack(run(net, deps)), { A: 5, B: 5, C: 0 });
  // on Tuesday the 10th A is still open: B takes the 11th and 12th, after C
  const r = run(net, deps, D(10));
  assert.deepEqual([r.end, ends(r), slack(r)], [D(12), { A: D(10), B: D(12), C: D(11) }, { A: 0, B: 0, C: 1 }]);
  assert.deepEqual(ends(run([T('A', 1, 2)], [], D(6))), { A: D(8) }, 'today is a day off');
});

test('a finished task counts with the day it was done and is never critical', () => {
  const done = d => T('A', 1, 2, { percent: 100, actual_done: D(d) }), B = T('B', 3, 4);
  let r = run([done(4), B], [['B', 'A']], D(4));
  assert.deepEqual([ends(r), slack(r), r.links.size], [{ B: D(8) }, { B: 0 }, 0]);     // 5 and 8
  r = run([done(1), B], [['B', 'A']], D(2));
  assert.equal(r.end, D(4), 'done early does not pull a planned start forward');
  assert.deepEqual(run([done(1)], []), { end: null, critical: 0, undated: 0, tasks: new Map(), links: new Set() });
});

test('a planned start is "not earlier than": the wait before it is slack of the task before', () => {
  const r = run([T('A', 1, 2), T('B', 9, 10)], [['B', 'A']]);
  assert.deepEqual([r.end, slack(r), links(r)], [D(10), { A: 4, B: 0 }, []]);          // 3, 4, 5, 8
});

test('a short cut between two critical tasks is not on the path; archived and undated tasks are out', () => {
  const r = run([T('A', 1, 1), T('B', 2, 2), T('C', 3, 3), T('Z', 1, 30, { archived_at: 'x' }), T('U', 1, null)], [['B', 'A'], ['C', 'B'], ['C', 'A'], ['Z', 'C'], ['U', 'C']]);
  assert.deepEqual([r.end, r.critical, r.undated, [...r.tasks.keys()], links(r)], [D(3), 3, 1, ['A', 'B', 'C'], ['A>B', 'B>C']]);
});

test('a circle does not hang and leaves the other tasks right', () => {
  const r = run([T('A', 1, 2), T('B', 1, 2), T('C', 1, 2), T('D', 1, 4)], [['A', 'B'], ['B', 'A'], ['C', 'B'], ['A', 'D']]);
  assert.deepEqual([r.end, slack(r)], [D(4), { D: 0 }]);
  assert.equal(run([T('A', 1, 2)], [['A', 'A']]).end, null);
});

// Day by day, straight from the definitions. Slack is found by trying: a task is made to end n working days later until
// the project ends later.
function reference(tasks, deps, c, day) {
  const next = d => { while (!c.isWorking(d)) d = addDays(d, 1); return d; };
  const plus = (d, n) => { for (; n > 0; n--) d = next(addDays(d, 1)); return d; };
  const open = tasks.filter(t => t.percent < 100 && t.planned_due), by = new Map(tasks.map(t => [t.id, t]));
  const finish = (held, by_n) => {
    const memo = new Map();
    const endOf = id => {
      if (memo.has(id)) return memo.get(id);
      const t = by.get(id);
      let from = t.planned_start, days = 0;
      if (from) for (let d = from; d <= t.planned_due; d = addDays(d, 1)) days += c.isWorking(d) ? 1 : 0;
      else for (from = t.planned_due; !c.isWorking(from);) from = addDays(from, -1);
      for (const x of deps) if (x.task_id === id) {
        const a = by.get(x.depends_on_id), e = a.percent === 100 ? a.actual_done : a.planned_due ? endOf(a.id) : null;
        if (e && e >= from) from = addDays(e, 1);
      }
      let e = plus(next(from), Math.max(1, days) - 1);
      if (e < day) e = next(day);
      if (id === held) e = plus(e, by_n);
      memo.set(id, e);
      return e;
    };
    const all = new Map(open.map(t => [t.id, endOf(t.id)]));
    return { all, end: [...all.values()].sort().at(-1) ?? null };
  };
  const plain = finish();
  return { end: plain.end, tasks: new Map(open.map(t => { let n = 0; while (finish(t.id, n + 1).end === plain.end) n++; return [t.id, { critical: n === 0, slack: n, end: plain.all.get(t.id) }]; })) };
}

test('random networks agree with the slow reference', () => {
  let seed = 7;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  let critical = 0, loose = 0;
  for (let round = 0; round < 400; round++) {
    const c = makeCalendar({ weekend: [[5, 6], [0, 6], [], [5], [0, 1, 2, 3, 4, 5]][rnd(5)], holidays: Array.from({ length: rnd(6) }, () => D(1 + rnd(31))) });
    const day = D(1 + rnd(28)), size = 1 + rnd(9), tasks = [], deps = [];
    for (let i = 0; i < size; i++) {
      const from = 1 + rnd(25), kind = rnd(10), finished = rnd(5) === 0;
      tasks.push(T(i, kind === 0 ? null : from, kind === 1 ? null : from + rnd(7), finished ? { percent: 100, actual_done: D(1 + rnd(Number(day.slice(8)))) } : {}));
      for (let j = 0; j < i; j++) if (rnd(4) === 0) deps.push({ task_id: i, depends_on_id: j });
    }
    tasks.sort(() => rnd(3) - 1);
    const r = criticalPath(tasks, deps, c, day), want = reference(tasks, deps, c, day), text = JSON.stringify({ round, day, tasks, deps });
    assert.equal(r.end, want.end, text);
    assert.deepEqual(Object.fromEntries(r.tasks), Object.fromEntries(want.tasks), text);
    for (const x of r.tasks.values()) x.critical ? critical++ : loose++;
  }
  assert.ok(critical > 300 && loose > 300, `${critical} ${loose}`);
});

test('5000 tasks in one chain are quick; a plan of thousands of years has no date but does not fail', () => {
  const tasks = Array.from({ length: 5000 }, (_, i) => T(i, 1, 5)), deps = tasks.slice(1).map((t, i) => [t.id, i]);
  const t0 = performance.now(), r = run(tasks, deps), ms = performance.now() - t0;
  assert.deepEqual([r.critical, r.links.size, r.end], [5000, 4999, addDays(D(5), 7 * 4999)]);
  assert.ok(ms < 1000, `${ms} ms`);
  const long = run(tasks.map(t => ({ ...t, planned_start: '2000-01-01', planned_due: '2099-12-31' })), deps);
  assert.deepEqual([long.end, long.critical], [null, 5000]);
});

before(async () => {
  t = await start();
  ({ addDays, makeCalendar } = await import('../src/services/calendar.js'));
  ({ criticalPath } = await import('../src/services/critical.js'));
  cal = makeCalendar({ weekend: [5, 6], holidays: [] });
  await t.addUser('root', { admin: true });
  const id = await t.addUser('mgr'), v = await t.addUser('viewer');
  const admin = await t.signIn('root'); mgr = await t.signIn('mgr'); viewer = await t.signIn('viewer');
  url = '/projects/' + (await admin.post('/projects', { code: 'p1', name_ar: 'أ', name_en: 'A', manager_ids: [id] })).data.id;
  await mgr.post(url + '/members', { user_id: v, role: 'observer' });
  const g = (await mgr.post(url + '/groups', { name_ar: 'م', name_en: 'G' })).data;
  comp = (await mgr.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id })).data;
});
after(() => t.stop());

test('the plan carries the path, for everyone who sees the project, and follows a change', async () => {
  const mk = async extra => { const r = await mgr.post(url + '/tasks', { title_ar: 'م', title_en: 'T', component_id: comp.id, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };
  const plan = async (c = viewer) => (await c.get(url + '/plan')).data, of = (p, x) => p.tasks.find(z => z.id === x.id).path;
  assert.deepEqual((await plan()).critical_path, { end: null, critical: 0, undated: 0, links: 0 });
  // Monday to Wednesday, 2 days, and a third task alone; 2030-03-04 is a Monday
  const a = await mk({ planned_start: '2030-03-04', planned_due: '2030-03-06' }), b = await mk({ planned_start: '2030-03-07', planned_due: '2030-03-10', depends_on: [a.id] });
  const c = await mk({ planned_due: '2030-03-07' }), u = await mk({});
  let p = await plan();
  assert.deepEqual(p.critical_path, { end: '2030-03-10', critical: 2, undated: 1, links: 1 });
  assert.deepEqual([of(p, a), of(p, b), of(p, c), of(p, u)], [{ critical: true, slack: 0, end: '2030-03-06' }, { critical: true, slack: 0, end: '2030-03-10' }, { critical: false, slack: 1, end: '2030-03-07' }, null]);
  assert.deepEqual(p.dependencies, [{ task_id: b.id, depends_on_id: a.id, conflict: false, critical: true }]);
  await mgr.patch(`${url}/tasks/${a.id}`, { version: a.version, percent: 100 });
  p = await plan();
  assert.deepEqual([p.critical_path, of(p, a), p.dependencies[0].critical], [{ end: '2030-03-10', critical: 1, undated: 1, links: 0 }, null, false]);
  await mgr.post(`${url}/tasks/${b.id}/archive`);
  assert.equal((await plan()).critical_path.end, '2030-03-07');
});

test('the texts exist in both languages', () => assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort()));
