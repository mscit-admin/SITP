// The dashboard: who sees which projects, figures equal to the pages of each project, and nothing of other projects.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, live, behind, today, addDays;
const c = {}, id = {}, P = {};
const ok = r => { assert.ok(r.status < 300, JSON.stringify(r.data)); return r.data; };
const dash = async who => ok(await c[who].get('/dashboard'));
const codes = async who => (await dash(who)).projects.map(p => p.code).sort();

// tasks: [{ who, start, due, percent }], days from today
async function project(code, { status = 'active', start: from = -60, due = 60, people = {}, tasks = [], milestones = [] } = {}) {
  const p = ok(await c.root.post('/projects', { code, name_ar: 'م ' + code, name_en: 'P ' + code, status, start_date: day(from), due_date: day(due) })), url = '/projects/' + p.id;
  for (const [u, role] of Object.entries(people)) ok(await c.root.post(url + '/members', { user_id: id[u], role }));
  const g = ok(await c.root.post(url + '/groups', { name_ar: 'م', name_en: 'G' })), comp = ok(await c.root.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id }));
  P[code] = { id: p.id, url, comp: comp.id, tasks: [] };
  for (const x of tasks) {
    const row = ok(await c.root.post(url + '/tasks', { title_ar: 'مهمة', title_en: 'T', component_id: comp.id, assignee_id: x.who ? id[x.who] : null, planned_start: day(x.start), planned_due: day(x.due), weight: x.weight ?? 1 }));
    if (x.percent) ok(await c.root.patch(`${url}/tasks/${row.id}`, { percent: x.percent, version: row.version }));
    P[code].tasks.push(row);
  }
  for (const m of milestones) ok(await c.root.post(url + '/milestones', { name_ar: 'معلم', name_en: code + m, due_date: day(m) }));
  return P[code];
}
const day = n => (n === undefined || n === null ? null : addDays(today(), n));

before(async () => {
  t = await start();
  live = await import('../src/services/live.js');
  ({ today, addDays } = await import('../src/services/calendar.js'));
  ({ behind } = await import('../src/services/dashboard.js'));
  for (const u of ['root', 'mgr', 'ali', 'sami', 'obs', 'client1', 'stranger']) id[u] = await t.addUser(u, { admin: u === 'root' });
  for (const u of Object.keys(id)) c[u] = await t.signIn(u);
  await project('LATE', { people: { mgr: 'manager', ali: 'member', sami: 'member', obs: 'observer', client1: 'client' }, milestones: [-20, 10, 29, 90],
    tasks: [{ who: 'ali', start: -40, due: -15, percent: 20 }, { who: 'ali', start: -40, due: 40 }, { who: 'sami', start: 20, due: 40, weight: 3 }, { who: 'sami', start: -40, due: -20, percent: 100 }, { start: -30, due: -10 }, {}] });
  await project('GOOD', { people: { mgr: 'member', ali: 'client' }, tasks: [{ who: 'mgr', start: 30, due: 50 }] });
  // sami works here too: nobody who sees only LATE may learn of it
  await project('SECRET', { status: 'planning', people: { sami: 'member' }, milestones: [5], tasks: [{ who: 'sami', start: -40, due: -15 }, { who: 'sami', start: -40, due: -15 }] });
  await project('HELD', { status: 'on_hold', people: { mgr: 'manager' }, milestones: [3], tasks: [{ who: 'mgr', start: -40, due: -15 }] });
  await project('OLD', { people: { mgr: 'manager' }, milestones: [3], tasks: [{ who: 'mgr', start: -40, due: -15 }] });
  ok(await c.root.patch(P.OLD.url, { status: 'archived' }));
});
after(() => { live.closeStreams(); return t.stop(); });

test('who sees what: the projects where the person has task.view, all for administrators, none of the archived ones', async () => {
  assert.deepEqual(await codes('root'), ['GOOD', 'HELD', 'LATE', 'SECRET']);
  assert.deepEqual(await codes('mgr'), ['GOOD', 'HELD', 'LATE']);
  assert.deepEqual(await codes('ali'), ['LATE']);                // in GOOD a client only
  assert.deepEqual(await codes('sami'), ['LATE', 'SECRET']);
  assert.deepEqual(await codes('obs'), ['LATE']);
  for (const who of ['client1', 'stranger']) {
    const d = await dash(who);
    assert.deepEqual([d.projects, d.milestones, d.people, Object.values(d.figures).every(n => n === 0)], [[], [], [], true], who);
  }
  assert.equal((await t.client().get('/dashboard')).status, 401);
  for (const [who, sees] of [['root', true], ['ali', true], ['obs', true], ['client1', false], ['stranger', false]]) assert.equal((await c[who].get('/auth/me')).data.user.dashboard, sees, who);
});

test('access follows the role and the membership at once; the fixed permissions stay fixed, whatever is stored', async () => {
  const set = role => c.root.patch(`${P.LATE.url}/members/${id.obs}`, { role });
  ok(await set('client'));
  assert.deepEqual(await codes('obs'), []);
  ok(await set('observer'));
  assert.equal((await c.root.patch('/permissions', { 'client:task.view': true })).status, 400);
  await t.pool.query(`INSERT INTO app_settings(key, value) VALUES ('permissions', '{"client:task.view": true, "observer:task.view": false}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const { forgetSettings } = await import('../src/services/settings.js');
  forgetSettings();
  assert.deepEqual([await codes('client1'), await codes('obs')], [[], ['LATE']]);
  await t.pool.query("DELETE FROM app_settings WHERE key = 'permissions'"); forgetSettings();
  ok(await c.root.del(`${P.LATE.url}/members/${id.obs}`));
  assert.deepEqual(await codes('obs'), []);
  ok(await c.root.post(P.LATE.url + '/members', { user_id: id.obs, role: 'observer' }));
});

test('the figures of each project are those of its schedule page and of the list', async () => {
  // a pace from real snapshots, so that there is a forecast
  await t.pool.query('INSERT INTO project_snapshots(project_id, day, pct) SELECT $1, $2::date - n, 1 FROM generate_series(12, 20) n', [P.LATE.id, today()]);
  const d = await dash('root'), list = ok(await c.root.get('/projects')).projects;
  for (const p of d.projects) {
    const s = ok(await c.root.get(`/projects/${p.id}/schedule`)), l = list.find(x => x.id === p.id);
    assert.deepEqual([p.pct, p.planned_now, p.forecast, p.late, p.due_date, p.overdue, p.at_risk], [s.pct, s.planned_now, s.forecast, s.late, s.due_date, s.counts.overdue ?? 0, s.counts.at_risk ?? 0], p.code);
    assert.deepEqual([p.pct, p.tasks, p.done, p.overdue], [l.pct, l.tasks, l.done, l.overdue], p.code);
    for (const k of ['overdue', 'at_risk']) assert.equal(ok(await c.root.get(`/projects/${p.id}/tasks?schedule=${k}`)).total, p[k]);
  }
  const late = d.projects.find(p => p.code === 'LATE');
  assert.ok(late.forecast && late.overdue === 2 && late.at_risk === 1 && late.gap < -10);
});

test('key figures and people: projects at work only, and they add up', async () => {
  const d = await dash('mgr'), by = k => d.people.reduce((a, x) => a + x[k], 0);
  assert.deepEqual(d.figures, { active: 2, planning: 0, overdue: 2, at_risk: 1, milestones_soon: 2, milestones_late: 1, requests: 0 });
  assert.deepEqual([by('overdue'), by('at_risk')], [2, 1]);
  const report = ok(await c.mgr.get(P.LATE.url + '/report')).people.filter(x => x.id !== id.mgr).map(({ id, name, open, overdue, at_risk }) => ({ id, name, open, overdue, at_risk })).filter(x => x.open);
  assert.deepEqual(d.people.filter(x => x.id !== id.mgr), report);
  assert.equal(d.people.at(-1).id, null);                         // without an assignee: last, whatever the number
  assert.deepEqual(d.milestones.map(m => [m.name_en, m.schedule.state]), [['LATE-20', 'overdue'], ['LATE10', 'upcoming'], ['LATE29', 'upcoming']]);
});

test('people and milestones do not leak from projects the viewer may not see', async () => {
  const sami = async who => (await dash(who)).people.find(x => x.id === id.sami);
  assert.deepEqual(await sami('mgr'), { id: id.sami, name: 'sami name', open: 1, overdue: 0, at_risk: 0 });
  assert.deepEqual(await sami('ali'), await sami('mgr'));
  assert.deepEqual([(await sami('root')).open, (await sami('root')).overdue], [3, 2]);
  for (const who of ['mgr', 'ali', 'obs']) assert.ok(!JSON.stringify(await dash(who)).includes('SECRET'), who);
  assert.ok(!(await dash('ali')).people.some(x => x.id === id.mgr));   // ali is a client of the project where mgr has work
});

test('requests: those of others, where the viewer may approve now', async () => {
  const n = async who => { const d = await dash(who); assert.equal(d.figures.requests, d.projects.reduce((a, p) => a + p.requests, 0)); return d.figures.requests; };
  ok(await c.root.patch(P.LATE.url, { approval_required: true }));
  const task = P.LATE.tasks[1], r = await c.ali.patch(`${P.LATE.url}/tasks/${task.id}`, { percent: 10, version: task.version });
  assert.equal(r.status, 202);
  assert.deepEqual([await n('mgr'), await n('root'), await n('ali'), await n('sami'), await n('obs')], [1, 1, 0, 0, 0]);
  ok(await c.root.patch('/permissions', { 'manager:task.approve': false }));
  assert.equal(await n('mgr'), 0);
  // a right to approve does not bring one's own request
  ok(await c.root.patch('/permissions', { 'manager:task.approve': true, 'member:task.progress.any': true, 'member:task.approve': true }));
  assert.deepEqual([await n('mgr'), await n('ali'), await n('sami')], [1, 0, 1]);
  ok(await c.root.patch('/permissions', { 'member:task.approve': false, 'member:task.progress.any': false }));
});

test('order and the reasons a project falls behind', async () => {
  const d = await dash('root');
  assert.deepEqual(d.projects.map(p => p.code), ['LATE', 'SECRET', 'GOOD', 'HELD']);          // both behind with 2 overdue, LATE with one more at risk; then the rest, then those not at work
  assert.deepEqual(d.projects.find(p => p.code === 'HELD').behind, []);
  const b = (x, passed = false) => behind({ status: 'active', pct: 50, gap: 0, late: 0, ...x }, passed);
  assert.deepEqual([b({}), b({ gap: -9.9 }), b({ gap: -10 }), b({ late: 1 }), b({ gap: null, late: null }, true), b({ gap: -20, late: 3 })], [[], [], ['plan'], ['date'], ['date'], ['plan', 'date']]);
  assert.deepEqual([b({ status: 'done', gap: -50 }, true), b({ pct: 100, late: 9 }, true)], [[], []]);
});
