// Actual dates, planning, notifications, snapshots and the working calendar.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let today, t, admin, mgr, ali, aliId, mgrId, url, comp;
before(async () => {
  t = await start();
  ({ today } = await import('../src/services/calendar.js'));   // reads the configuration, so only after start()
  await t.addUser('root', { admin: true });
  mgrId = await t.addUser('mgr'); aliId = await t.addUser('ali');
  [admin, mgr, ali] = [await t.signIn('root'), await t.signIn('mgr'), await t.signIn('ali')];
  url = '/projects/' + (await admin.post('/projects', { code: 'p1', name_ar: 'أ', name_en: 'A', manager_ids: [mgrId] })).data.id;
  await mgr.post(url + '/members', { user_id: aliId, role: 'member' });
  const g = (await mgr.post(url + '/groups', { name_ar: 'م', name_en: 'G' })).data;
  comp = (await mgr.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id })).data;
});
after(() => t.stop());
const mk = async (extra = {}) => (await mgr.post(url + '/tasks', { title_ar: 'مهمة', title_en: 'Task', component_id: comp.id, ...extra })).data;
const set = (c, x, body) => c.patch(`${url}/tasks/${x.id}`, { version: x.version, ...body });
const daily = async day => (await import('../src/services/notifications.js')).dailyWork(day);
const kinds = async c => (await c.get('/me/notifications')).data.rows.map(n => n.kind);

test('actual dates follow the progress, and a manager can correct them', async () => {
  let x = await mk({ assignee_id: aliId });
  x = (await set(ali, x, { percent: 40 })).data;
  assert.deepEqual([x.actual_start, x.actual_done], [today(), null]);
  x = (await set(ali, x, { percent: 100 })).data;
  assert.equal(x.actual_done, today());
  assert.equal((await set(mgr, x, { actual_done: '2099-01-01' })).data.error, 'actual_in_future');
  assert.equal((await set(mgr, x, { actual_done: '2020-01-01' })).data.error, 'done_before_start');
  assert.equal((await set(mgr, x, { actual_done: null })).data.error, 'done_requires_100');
  x = (await set(mgr, x, { actual_start: '2020-01-01', actual_done: '2020-02-01' })).data;
  x = (await set(ali, x, { percent: 80 })).data;
  assert.deepEqual([x.actual_start, x.actual_done], ['2020-01-01', null]);
  assert.equal((await set(ali, x, { percent: 0 })).data.actual_start, null);
  assert.equal((await mgr.post(url + '/tasks', { title_ar: 'x', title_en: 'x', component_id: comp.id, planned_start: '2030-02-01', planned_due: '2030-01-01' })).data.error, 'due_before_start');
});

test('planning many tasks at once is all or nothing', async () => {
  const a = await mk(), b = await mk({ planned_start: '2030-05-01' });
  assert.equal((await mgr.post(url + '/tasks/plan', { task_ids: [a.id, b.id], planned_due: '2030-04-01' })).data.error, 'due_before_start');
  assert.equal((await mgr.get(`${url}/tasks?schedule=no_date&limit=200`)).data.tasks.filter(z => [a.id, b.id].includes(z.id)).length, 2);
  assert.deepEqual((await mgr.post(url + '/tasks/plan', { task_ids: [a.id, b.id], planned_due: '2030-06-01', assignee_id: aliId })).data, { changed: 2 });
  assert.deepEqual((await mgr.post(url + '/tasks/plan', { task_ids: [a.id, b.id], planned_due: '2030-06-01' })).data, { changed: 0 });
  assert.equal((await mgr.post(url + '/tasks/plan', { task_ids: [], planned_due: '2030-06-01' })).status, 400);
});

test('notifications: assignment, near and past dates, once each; seen only with access', async () => {
  await ali.post('/me/notifications/read', { up_to: 2147483647 });
  assert.equal((await ali.get('/me/notifications/count')).data.unread, 0);
  // far from real time, so nothing else is due: 2031-03-06 is a Thursday
  const x = await mk({ assignee_id: aliId, planned_due: '2031-03-06' });
  await mgr.post(url + '/milestones', { name_ar: 'إطلاق', name_en: 'Launch', due_date: '2031-03-06' });
  assert.equal((await kinds(ali))[0], 'assigned');
  const own = async kind => (await t.pool.query('SELECT count(*)::int AS n FROM notifications WHERE kind=$1 AND entity_id=$2 AND user_id=$3', [kind, x.id, aliId])).rows[0].n;
  await daily('2031-03-01'); assert.equal(await own('due_soon'), 0);                      // Saturday: 5 working days left... none yet
  await daily('2031-03-04'); await daily('2031-03-05'); assert.equal(await own('due_soon'), 1);
  await daily('2031-03-08'); assert.equal(await own('overdue'), 0);                       // Saturday after the due Thursday
  await daily('2031-03-09'); await daily('2031-03-10'); assert.equal(await own('overdue'), 1);
  assert.deepEqual((await kinds(mgr)).filter(k => k.startsWith('milestone')), ['milestone_overdue', 'milestone_due_soon']);
  assert.ok((await ali.get('/me/tasks')).data.tasks.some(z => z.id === x.id));
  assert.ok((await ali.get('/me/notifications/count')).data.unread >= 3);

  // leaving the project: no notifications, and the tasks are free
  assert.equal((await mgr.del(`${url}/members/${aliId}`)).status, 200);
  assert.deepEqual([await kinds(ali), (await ali.get('/me/notifications/count')).data.unread, (await ali.get('/me/tasks')).data.tasks], [[], 0, []]);
  assert.equal((await mgr.get(`${url}/tasks?limit=200`)).data.tasks.filter(z => z.assignee_id).length, 0);
  assert.equal((await mgr.get(url + '/audit')).data.rows[0].old_value.unassigned_tasks > 0, true);
  await mgr.post(url + '/members', { user_id: aliId, role: 'member' });
});

test('an observer cannot be assigned, and a member who becomes one loses the tasks', async () => {
  const x = await mk({ assignee_id: aliId });
  await mgr.patch(`${url}/members/${aliId}`, { role: 'observer' });
  assert.equal((await mgr.get(`${url}/tasks?assignee=none&limit=200`)).data.tasks.some(z => z.id === x.id), true);
  assert.equal((await mgr.post(url + '/tasks', { title_ar: 'x', title_en: 'x', component_id: comp.id, assignee_id: aliId })).data.error, 'assignee_not_member');
  assert.equal((await mgr.post(url + '/tasks', { title_ar: 'x', title_en: 'x', component_id: comp.id, assignee_id: aliId + 999 })).data.error, 'assignee_not_member');
});

test('snapshots: one per project and day, and the schedule shows them; overdue counts agree', async () => {
  await t.pool.query('DELETE FROM project_snapshots');
  await daily('2020-01-05'); await daily('2020-01-05'); await daily('2020-01-06');
  await mk({ planned_due: '2020-01-02' });
  const s = (await mgr.get(url + '/schedule')).data;
  assert.deepEqual(s.actual.map(a => a.day), ['2020-01-05', '2020-01-06', today()]);
  assert.equal(s.counts.overdue, 1);
  assert.equal((await mgr.get('/projects')).data.projects[0].overdue, 1);
  assert.equal((await mgr.get(url + '/tasks?schedule=overdue')).data.total, 1);
});

test('calendar: only administrators change it, holidays may last several days, changes are audited', async () => {
  assert.deepEqual((await ali.get('/calendar')).data, { weekend: [5, 6], holidays: [] });
  const body = { name_ar: 'عيد', name_en: 'Eid', from: '2027-03-09', to: '2027-03-11' };
  assert.equal((await mgr.post('/calendar/holidays', body)).status, 403);
  assert.equal((await admin.post('/calendar/holidays', { ...body, to: '2027-03-08' })).data.error, 'invalid_holiday_range');
  assert.equal((await admin.post('/calendar/holidays', body)).status, 201);
  assert.equal((await admin.post('/calendar/holidays', { ...body, from: '2027-03-11', to: '2027-03-12' })).data.error, 'holiday_exists');
  assert.equal((await ali.get('/calendar')).data.holidays.length, 3);
  assert.equal((await admin.del('/calendar/holidays/2027-03-10')).status, 200);
  assert.equal((await admin.del('/calendar/holidays/2027-03-10')).status, 404);
  assert.equal((await admin.put('/calendar/weekend', { weekend: [0, 1, 2, 3, 4, 5, 6] })).status, 400);
  assert.equal((await admin.put('/calendar/weekend', { weekend: [5] })).status, 200);
  assert.deepEqual((await admin.get('/audit')).data.rows.slice(0, 3).map(r => [r.action, r.entity]), [['update', 'calendar'], ['remove', 'holiday'], ['create', 'holiday']]);
});
