// Presence by signing in and out, leave, who sees what of both, and the work that they touch.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { PASSWORD, start } from './helper.js';

let t, A, L, M, clock, root, lead;
const id = {}, one = async (sql, p) => (await t.pool.query(sql, p)).rows[0], all = async (sql, p) => (await t.pool.query(sql, p)).rows;
const rows = user => all('SELECT * FROM presences WHERE user_id = $1 AND NOT voided ORDER BY started_at', [id[user]]);
const open = async user => (await rows(user)).filter(p => !p.ended_at).length;
const at = wall => clock.fromWall(wall), wall = d => clock.toWall(d);
const day = n => M.addDays(M.today(), n);
const set = async f => { const r = await root.patch('/attendance/settings', f); assert.equal(r.status, 200, JSON.stringify(r.data)); };
const clean = async (out = true) => { if (out) await t.pool.query('UPDATE sessions SET revoked_at = now() WHERE user_id <> ALL ($1)', [[id.root, id.lead]]); await t.pool.query('TRUNCATE presences, presence_changes, attendance_days, attendance_notes, leave_requests, notifications RESTART IDENTITY'); A.forgetSeen(); };
const present = (user, from, to, confirmed = true) => t.pool.query('INSERT INTO presences(user_id, day, started_at, ended_at, confirmed) VALUES ($1,$2,$3,$4,$5) RETURNING id', [id[user], from.slice(0, 10), at(from), to && at(to), confirmed]).then(r => r.rows[0].id);
const expectedOn = (user, d, starts = '08:00') => t.pool.query('INSERT INTO attendance_days(user_id, day, starts, grace) VALUES ($1,$2,$3,15)', [id[user], d, starts]);
const code = r => [r.status, r.data.error];

before(async () => {
  t = await start({ TIME_ZONE: 'Europe/Berlin' });
  A = await import('../src/services/attendance.js'); L = await import('../src/services/leave.js'); M = await import('../src/services/calendar.js'); clock = await import('../src/services/announcements.js');
  for (const [u, admin] of [['root', true], ['admin2', true], ['lead'], ['other'], ['sara'], ['omar'], ['guest'], ['left']]) id[u] = await t.addUser(u, { admin });
  await t.pool.query(`UPDATE users SET created_at = now() - interval '900 days'`);
  root = await t.signIn('root');
  await t.pool.query(`UPDATE calendar SET weekend = '{}'`);
  for (const u of ['sara', 'omar', 'left']) assert.equal((await root.patch('/users/' + id[u], { manager_id: id.lead })).status, 200);
  const p = (await root.post('/projects', { code: 'P1', name_ar: 'م', name_en: 'P', manager_ids: [id.other] })).data;
  id.project = p.id;
  for (const [u, role] of [['sara', 'member'], ['omar', 'member'], ['guest', 'client']]) await root.post(`/projects/${p.id}/members`, { user_id: id[u], role });
  lead = await t.signIn('lead');
});
beforeEach(() => clean());
after(() => t.stop());

test('off: nothing is written and nothing is shown', async () => {
  const c = await t.signIn('sara');
  await c.get('/me/tasks'); await c.post('/auth/logout'); await A.sweep();
  assert.equal((await rows('sara')).length, 0);
  const d = await t.signIn('sara');
  assert.equal((await d.get('/auth/me')).data.user.attendance, null);
  for (const p of ['/attendance/mine', '/attendance/now', '/attendance/team/today']) assert.deepEqual(code(await d.get(p)), [409, 'attendance_off']);
  assert.deepEqual(code(await d.post('/attendance/in')), [409, 'attendance_off']);
  assert.deepEqual(code(await d.post('/attendance/leave', { type: 'annual', first_day: day(1), last_day: day(1), send: true })), [409, 'attendance_off']);
  assert.deepEqual((await d.get(`/projects/${id.project}/absences`)).data, { absences: [] });
  assert.equal((await d.get('/attendance/settings')).status, 403);
  assert.equal((await one('SELECT count(*)::int AS n FROM presences')).n, 0);
});

test('turned on by an administrator; people who are already signed in arrive with their next request', async () => {
  const c = await t.signIn('sara');
  await set({ enabled: true });
  assert.equal((await one(`SELECT value FROM app_settings WHERE key = 'attendance'`)).value.since, M.today());
  for (const p of ['/me/notifications/count', '/me/notifications', '/chat/unread', '/announcements']) await c.get(p);
  assert.equal(await open('sara'), 0);                    // what an open page asks for by itself is not an arrival
  await c.get('/me/tasks');
  assert.equal(await open('sara'), 1);
  assert.deepEqual((await c.get('/auth/me')).data.user.attendance, { mine: true, team: false });
  assert.deepEqual(code(await root.patch('/attendance/settings', { day_start: '17:00' })), [400, 'day_end_before_start']);
  assert.equal((await root.patch('/attendance/settings', { day_start: '8:00' })).data.error, 'invalid_field');
});

test('signing in opens one presence and signing out closes it, several times a day', async () => {
  const c = await t.signIn('sara');
  await c.get('/me/tasks'); await c.get('/auth/me');
  assert.equal((await rows('sara')).length, 1);
  assert.deepEqual((await c.post('/auth/logout')).data, { ok: true });
  let [p] = await rows('sara');
  assert.ok(p.ended_at && p.confirmed && Date.now() - p.ended_at < 5000);
  await t.signIn('sara');
  assert.deepEqual([(await rows('sara')).length, await open('sara')], [2, 1]);
  const cols = (await all(`SELECT column_name FROM information_schema.columns WHERE table_name IN ('presences', 'presence_changes', 'attendance_days', 'attendance_notes')`)).map(x => x.column_name);
  assert.ok(!cols.some(x => /ip|agent|address|path/.test(x)));
});

test('with two devices the presence goes on until the last one signs out', async () => {
  const a = await t.signIn('sara'), b = await t.signIn('sara');
  assert.equal((await rows('sara')).length, 1);
  assert.deepEqual((await a.post('/auth/logout')).data, { ok: true, still_present: true });
  assert.equal(await open('sara'), 1);
  assert.deepEqual((await b.post('/auth/logout')).data, { ok: true });
  assert.equal(await open('sara'), 0);
  // both at once: one end
  const [x, y] = [await t.signIn('sara'), await t.signIn('sara')];
  await Promise.all([x.post('/auth/logout'), y.post('/auth/logout')]);
  assert.equal(await open('sara'), 0);
  assert.equal((await rows('sara')).length, 2);
});

test('two sign-ins and two first requests at the same moment make one record', async () => {
  await Promise.all([1, 2, 3, 4].map(() => t.signIn('omar')));
  assert.equal((await rows('omar')).length, 1);
  const c = await t.signIn('omar');
  await clean(false);
  await Promise.all([1, 2, 3, 4].map(() => c.get('/me/tasks')));
  assert.equal((await rows('omar')).length, 1);
  await clean(false);
  await Promise.all([1, 2, 3].map(() => c.post('/attendance/in')));
  assert.equal((await rows('omar')).length, 1);
});

test('the password step alone is not an arrival, the second step is', async () => {
  const { base32Encode, totp } = await import('../src/services/totp.js'), { encrypt } = await import('../src/services/crypto.js');
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  await t.pool.query('UPDATE users SET totp_enabled = true, totp_secret = $2 WHERE id = $1', [id.sara, encrypt(secret, id.sara)]);
  const c = t.client();
  assert.equal((await c.post('/auth/login', { username: 'sara', password: PASSWORD })).data.stage, 'verify');
  await c.get('/auth/me');
  assert.equal((await rows('sara')).length, 0);
  const half = t.client();
  await half.post('/auth/login', { username: 'sara', password: PASSWORD });
  assert.equal((await c.post('/auth/2fa/verify', { code: totp(secret) })).status, 200);
  assert.equal(await open('sara'), 1);
  await half.post('/auth/logout');                        // leaving the code screen is no departure
  assert.equal(await open('sara'), 1);
  await half.post('/auth/login', { username: 'sara', password: PASSWORD });
  assert.deepEqual((await c.post('/auth/logout')).data, { ok: true });       // and a half session does not hold the presence
  assert.equal(await open('sara'), 0);
  await t.pool.query('UPDATE users SET totp_enabled = false, totp_secret = NULL WHERE id = $1', [id.sara]);
});

test('by the button only: signing in writes nothing, signing out still closes; leaving is not undone by the next request', async () => {
  await set({ by_sign_in: false });
  const c = await t.signIn('sara');
  await c.get('/me/tasks');
  assert.equal((await rows('sara')).length, 0);
  assert.equal((await c.get('/attendance/now')).data.present, false);
  assert.equal((await c.post('/attendance/in')).data.present, true);
  await c.post('/auth/logout');
  assert.equal(await open('sara'), 0);
  await set({ by_sign_in: true });
  await clean();
  const d = await t.signIn('sara');
  const gone = await d.post('/attendance/out');
  assert.equal(gone.data.present, false);
  assert.ok(gone.data.left);
  A.forgetSeen();
  await d.get('/me/tasks');
  assert.equal(await open('sara'), 0);
  assert.deepEqual(code(await d.post('/attendance/out')), [409, 'not_present']);
  await d.post('/attendance/in'); await d.post('/attendance/in');
  assert.deepEqual([(await rows('sara')).length, await open('sara')], [2, 1]);
});

test('ended by an administrator, a new password, an expired session: no departure at that moment', async () => {
  const c = await t.signIn('sara'), b = await t.signIn('sara');
  assert.equal((await c.post('/auth/change-password', { current_password: PASSWORD, new_password: PASSWORD + 'x' })).status, 200);
  assert.equal((await b.get('/me/tasks')).status, 401);
  assert.equal(await open('sara'), 1);
  await root.del('/security/sessions/user/' + id.sara);
  await A.sweep();
  assert.equal(await open('sara'), 1);                    // time to sign in again
  await t.pool.query('UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE username = $1) WHERE id = $2', ['omar', id.sara]);
  await t.signIn('sara');
  assert.deepEqual([(await rows('sara')).length, await open('sara')], [1, 1]);
  // nobody comes back: it ends where the person was last seen, and says so
  await root.del('/security/sessions/user/' + id.sara);
  await t.pool.query(`UPDATE presences SET day = day - 1, started_at = now() - interval '4 hours', seen_at = now() - interval '2 hours'`);
  assert.deepEqual(await A.sweep(), { closed: 1 });
  const [p] = await rows('sara');
  assert.equal(p.confirmed, false);
  assert.ok(Math.abs(Date.now() - 2 * 3600_000 - p.ended_at) < 5000);
  // the browser was closed: the session is live until it is idle too long, and the presence with it
  await clean();
  await t.signIn('sara');
  const noon = new Date();
  await t.pool.query(`UPDATE presences SET day = $1, started_at = $2, seen_at = $3`, [clock.toWall(noon).slice(0, 10), new Date(noon - 60_000 * 50), new Date(noon - 60_000 * 45)]);
  await A.sweep();
  assert.equal(await open('sara'), 1);
  await t.pool.query(`UPDATE sessions SET last_seen_at = now() - interval '2 hours' WHERE user_id = $1`, [id.sara]);
  await A.sweep();
  assert.equal(await open('sara'), 0);
  assert.equal((await rows('sara'))[0].confirmed, false);
});

test('midnight, the limit after the end of the day, and the next morning', async () => {
  const s = id.omar;
  await t.pool.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1', [s]);
  await A.signedIn(s, at('2026-05-04T22:30'));
  await A.signedOut(s, at('2026-05-05T01:10'));           // over midnight: of the day it began
  let [p] = await rows('omar');
  assert.deepEqual([p.day, wall(p.ended_at), p.confirmed], ['2026-05-04', '2026-05-05T01:10', true]);
  await clean();
  // signed in at 8, last seen at 17:20, and the next request is of the next morning with the same session
  await A.signedIn(s, at('2026-05-04T08:00'));
  await A.seen(s, at('2026-05-04T17:20'));
  await A.seen(s, at('2026-05-05T07:55'));
  const list = await rows('omar');
  assert.deepEqual(list.map(x => [x.day, wall(x.started_at), x.ended_at && wall(x.ended_at), x.confirmed]),
    [['2026-05-04', '2026-05-04T08:00', '2026-05-04T17:20', false], ['2026-05-05', '2026-05-05T07:55', null, true]]);
  await clean();
  // never more than eight hours after the end of the working day (16:00)
  await A.signedIn(s, at('2026-05-04T09:00'));
  for (let h = 10; h < 24; h++) await A.seen(s, at(`2026-05-04T${h}:00`));
  await A.seen(s, at('2026-05-05T02:00'));
  [p] = await rows('omar');
  assert.deepEqual([wall(p.ended_at), p.confirmed], ['2026-05-04T23:00', false]);
  await clean();
  await A.signedIn(s, at('2026-05-04T23:00'));            // a start after that gets its own eight hours
  await A.signedOut(s, at('2026-05-05T09:00'));
  [p] = await rows('omar');
  assert.ok(p.ended_at <= at('2026-05-05T07:00'));
  assert.equal(p.confirmed, false);
});

test('summer time: days and hours are right when the clock changes', async () => {
  const s = id.omar;
  await t.pool.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1', [s]);
  await A.signedIn(s, at('2026-03-28T22:00'));            // 29 March 2026: 02:00 becomes 03:00
  await A.seen(s, at('2026-03-29T00:30'));
  await A.signedOut(s, at('2026-03-29T04:00'));
  await A.signedIn(s, at('2026-10-24T22:00'));            // 25 October 2026: 03:00 becomes 02:00
  await A.seen(s, at('2026-10-25T00:30')); await A.seen(s, at('2026-10-25T01:59'));
  await A.signedOut(s, at('2026-10-25T04:00'));
  await A.signedIn(s, new Date('2026-07-01T22:30:00Z'));  // half past midnight in Berlin
  await A.signedOut(s, new Date('2026-07-01T23:30:00Z'));
  const get = async m => (await lead.get(`/attendance/team/people/${s}?month=${m}`)).data;
  const march = await get('2026-03'), october = await get('2026-10'), july = await get('2026-07');
  assert.equal(march.days[27].minutes, 5 * 60);
  assert.equal(october.days[23].minutes, 7 * 60);
  assert.deepEqual([july.days[1].day, july.days[1].minutes, july.days[0].minutes], ['2026-07-02', 60, 0]);
  assert.deepEqual([march.days[27].presences[0].start, march.days[27].presences[0].end], ['2026-03-28T22:00', '2026-03-29T04:00']);
});

test('the service was down for hours, or came back from a backup: ends where people were last seen', async () => {
  const s = id.omar;
  await t.pool.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1', [s]);
  await A.signedIn(s, at('2026-05-04T08:00'));
  await A.seen(s, at('2026-05-04T11:00'));
  A.forgetSeen();                                         // a new process
  await A.sweep(at('2026-05-04T15:00'));
  const [p] = await rows('omar');
  assert.deepEqual([wall(p.ended_at), p.confirmed], ['2026-05-04T11:00', false]);
  await clean();
  await t.pool.query('INSERT INTO presences(user_id, day, started_at, seen_at) VALUES ($1,$2,$3,$4)', [s, '2026-04-01', at('2026-04-01T08:00'), at('2026-04-01T12:00')]);
  await A.sweep();
  assert.equal(wall((await rows('omar'))[0].ended_at), '2026-04-01T12:00');
});

test('who is expected is written once a day; lateness needs a service that was up in the morning', async () => {
  const since = s => t.pool.query(`UPDATE app_settings SET value = jsonb_set(value, '{since}', to_jsonb($1::text)) WHERE key = 'attendance'`, [s]).then(async () => (await import('../src/services/settings.js')).forgetSettings());
  const days = () => all('SELECT user_id, day, starts FROM attendance_days ORDER BY user_id');
  await since('2026-05-04');
  await A.sweep(at('2026-05-04T00:01'));
  assert.equal((await days()).length, 0);                 // the day it was turned on does not count
  await A.sweep(at('2026-05-05T00:01'));
  const first = await days();
  assert.deepEqual(first.map(x => x.user_id), ['lead', 'other', 'sara', 'omar', 'left'].map(u => id[u]).sort((a, b) => a - b));      // no administrators, not who is only a client
  assert.equal(first[0].starts, '08:00:00');
  A.forgetSeen(); await A.sweep(at('2026-05-05T10:00'));
  assert.equal((await days()).length, 5);
  await clean(); await A.sweep(at('2026-05-05T10:00'));
  assert.equal((await days())[0].starts, null);
  await clean(); await A.sweep(at('2026-05-05T16:30'));
  assert.equal((await days()).length, 0);                 // down the whole working day: nobody was absent
  await t.pool.query(`UPDATE calendar SET weekend = '{2}'`);      // 5 May 2026 is a Tuesday
  await clean(); await A.sweep(at('2026-05-05T00:01'));
  assert.equal((await days()).length, 0);
  await t.pool.query(`UPDATE calendar SET weekend = '{}'`);
  await since(M.today());
});

test('late, absent, on leave, day off and the totals of a month', async () => {
  const d = n => `2026-05-${String(n).padStart(2, '0')}`;
  for (let n = 4; n <= 12; n++) await expectedOn('sara', d(n));
  await present('sara', d(4) + 'T08:15', d(4) + 'T16:00');       // within the grace
  await present('sara', d(5) + 'T08:16', d(5) + 'T12:00');       // late
  await present('sara', d(5) + 'T13:00', d(5) + 'T17:00', false);
  await t.pool.query(`INSERT INTO holidays(day, name_ar, name_en) VALUES ('2026-05-06', 'ع', 'h')`);
  const leave = (type, a, b) => t.pool.query(`INSERT INTO leave_requests(user_id, type, first_day, last_day, status, asked_at, decided_at, decided_by) VALUES ($1,$2,$3,$4,'approved',now(),now(),$5)`, [id.sara, type, d(a), d(b), id.lead]);
  await leave('sick', 6, 7); await leave('mission', 8, 8);
  const m = (await lead.get(`/attendance/team/people/${id.sara}?month=2026-05`)).data, by = n => m.days[n - 1];
  assert.deepEqual([4, 5, 6, 7, 8, 9].map(n => by(n).state), ['present', 'present', 'off', 'leave', 'leave', 'absent']);
  assert.deepEqual([by(4).late, by(5).late], [null, 16]);
  assert.equal(by(3).state, 'none');                      // before it was followed
  const { leave: types, ...rest } = m.totals;
  assert.deepEqual(rest, { present: 3, minutes: 465 + 224, unconfirmed: 1, unconfirmed_minutes: 240, late: 1, absent: 4 });
  assert.deepEqual([types.sick, types.mission, types.annual], [1, 1, 0]);
  const table = (await lead.get('/attendance/team/month?month=2026-05')).data.people;
  assert.deepEqual(table.map(x => x.id).sort(), [id.sara, id.omar, id.left].sort());
  assert.equal(table.find(x => x.id === id.sara).absent, 4);
  await t.pool.query('DELETE FROM holidays');
});

test('today at a glance', async () => {
  const now = new Date(), today = M.today(), names = async () => Object.fromEntries((await lead.get('/attendance/team/today')).data.people.map(p => [p.full_name.split(' ')[0], p]));
  await t.pool.query('INSERT INTO presences(user_id, day, started_at) VALUES ($1,$2,$3)', [id.sara, today, now]);
  await t.pool.query('INSERT INTO presences(user_id, day, started_at, ended_at, confirmed) VALUES ($1,$2,$3,$3,false)', [id.omar, today, now]);
  await t.pool.query(`INSERT INTO leave_requests(user_id, type, first_day, last_day, status, asked_at, decided_at, decided_by) VALUES ($1,'sick',$2,$3,'approved',now(),now(),$4)`, [id.left, today, day(2), id.lead]);
  const p = await names();
  assert.deepEqual([p.sara.state, p.omar.state, p.omar.confirmed, p.left.state, p.left.leave], ['present', 'left', false, 'leave', { type: 'sick', until: day(2) }]);
  await clean();
  assert.equal((await names()).sara.state, 'waiting');
  const { todayOf } = await import('../src/services/attendancemonth.js'), team = [{ id: id.sara, full_name: 'x' }];
  await expectedOn('sara', '2026-05-05');
  assert.deepEqual([(await todayOf(t.pool, team, at('2026-05-05T08:15')))[0].late, (await todayOf(t.pool, team, at('2026-05-05T08:40')))[0].late], [null, 40]);
});

test('people left out have no presence rows, whatever they do', async () => {
  for (const u of ['admin2', 'guest']) {
    const c = await t.signIn(u);
    await c.get('/me/tasks'); await c.get('/auth/me');
    assert.deepEqual(code(await c.post('/attendance/in')), [409, 'attendance_not_followed']);
    await c.post('/auth/logout');
    assert.equal((await rows(u)).length, 0);
  }
  const c = await t.signIn('sara');
  assert.equal(await open('sara'), 1);
  assert.equal((await root.patch('/attendance/settings/people/' + id.sara, { followed: false })).status, 200);
  assert.equal(await open('sara'), 0);
  await c.get('/me/tasks'); await c.post('/auth/logout'); await t.signIn('sara');
  assert.equal((await rows('sara')).length, 1);           // only the one of before, closed
  assert.deepEqual(code(await root.post(`/attendance/team/people/${id.sara}/presences`, { start: '2026-05-04T08:00', end: '2026-05-04T09:00', reason: 'x' })), [409, 'attendance_not_followed']);
  assert.deepEqual(code(await (await t.signIn('sara')).post('/attendance/leave', { type: 'annual', first_day: day(1), last_day: day(1), send: true })), [409, 'attendance_not_followed']);
  await root.patch('/attendance/settings/people/' + id.sara, { followed: null });
  // an administrator who is an employee
  await root.patch('/attendance/settings/people/' + id.admin2, { followed: true });
  await t.signIn('admin2');
  assert.equal(await open('admin2'), 1);
  await root.patch('/attendance/settings/people/' + id.admin2, { followed: null });
  assert.equal((await one(`SELECT count(*)::int AS n FROM audit_log WHERE new_value ? 'followed'`)).n, 4);
});

test('who sees what: self, direct manager, other manager, colleague, client, administrator', async () => {
  const record = await present('sara', '2026-05-04T08:00', '2026-05-04T16:00');
  const sara = await t.signIn('sara'), as = { lead, root, other: await t.signIn('other'), omar: await t.signIn('omar'), guest: await t.signIn('guest'), sara };
  const r = (await sara.post('/attendance/leave', { type: 'sick', first_day: day(2), last_day: day(3), reason: 'private words', send: true })).data;
  const person = `/attendance/team/people/${id.sara}`, status = async path => Object.fromEntries(await Promise.all(Object.entries(as).map(async ([k, c]) => [k, (await c.get(path)).status])));
  assert.deepEqual(await status(person), { lead: 200, root: 200, other: 403, omar: 403, guest: 403, sara: 403 });
  for (const p of ['today', 'month', 'leave']) assert.deepEqual(Object.values(await status('/attendance/team/' + p)).slice(2), [403, 403, 403, 403], p);
  assert.equal((await sara.get('/attendance/team/month.xlsx')).status, 403);
  // a manager of somebody else: the same answer as for nobody
  await root.patch('/users/' + id.other, { manager_id: null }); await root.patch('/users/' + id.guest, { manager_id: id.other });
  const o = as.other;
  assert.deepEqual([(await o.get(person)).data, (await o.get('/attendance/team/people/999999')).data], [{ error: 'user_not_found' }, { error: 'user_not_found' }]);
  for (const [m, p, b] of [['POST', person + '/presences', { start: '2026-05-05T08:00', end: '2026-05-05T09:00', reason: 'x' }], ['PATCH', '/attendance/team/presences/' + record, { start: '2026-05-04T08:00', end: '2026-05-04T09:00', reason: 'x' }], ['POST', `/attendance/team/presences/${record}/remove`, { reason: 'x' }],
    ['POST', `/attendance/leave/${r.id}/approve`], ['POST', `/attendance/leave/${r.id}/reject`, { reason: 'x' }], ['POST', `/attendance/leave/${r.id}/withdraw`], ['PATCH', '/attendance/leave/' + r.id, { type: 'annual' }]]) assert.equal((await o.call(m, p, b ?? {})).status, 404, p);
  assert.deepEqual((await o.get('/attendance/team/today')).data, { today: M.today(), people: [], waiting: [] });
  // the reason: the person and those who decide
  assert.ok(JSON.stringify((await lead.get('/attendance/team/today')).data.waiting).includes('private words'));
  assert.ok(JSON.stringify((await sara.get('/attendance/mine')).data.requests).includes('private words'));
  await lead.post(`/attendance/leave/${r.id}/approve`);
  // colleagues of the project: only that, and until when; a client nothing; an outsider no project
  const away = (await as.omar.get(`/projects/${id.project}/absences`)).data;
  assert.deepEqual(away, { absences: [{ user_id: id.sara, full_name: 'sara name', first_day: day(2), last_day: day(3) }] });
  assert.equal((await as.guest.get(`/projects/${id.project}/absences`)).status, 403);
  assert.deepEqual(code(await lead.get(`/projects/${id.project}/absences`)), [404, 'project_not_found']);
  assert.equal((await one(`SELECT count(*)::int AS n FROM audit_log WHERE new_value::text LIKE '%private words%'`)).n, 0);
  for (const u of Object.values(as)) assert.ok(!JSON.stringify((await u.get('/me/notifications')).data).includes('private'));
  await root.patch('/users/' + id.guest, { manager_id: null });
});

test('allowance: working days of the calendar, per year, an own number, and asking for more', async () => {
  const sara = await t.signIn('sara'), y = Number(M.today().slice(0, 4)) + 1;
  await t.pool.query(`UPDATE calendar SET weekend = '{5,6}'`);
  const count = (a, b) => { const cal = M.makeCalendar({ weekend: [5, 6], holidays: [] }); return cal.count(a, b); };
  await set({ annual_days: 10 });
  const ask = async (a, b, type = 'annual') => (await sara.post('/attendance/leave', { type, first_day: a, last_day: b, send: true })).data.id;
  const first = await ask(`${y - 1}-12-20`, `${y}-01-08`);        // over new year: counted in each
  const before = count(`${y - 1}-12-20`, `${y - 1}-12-31`), since = count(`${y}-01-01`, `${y}-01-08`);
  assert.equal((await lead.post(`/attendance/leave/${first}/approve`)).status, 200);
  const balance = async year => (await sara.get(`/attendance/mine?month=${year}-06`)).data.balance;
  assert.deepEqual(await balance(y - 1), { year: y - 1, allowance: 10, used: before, asked: 0, remaining: 10 - before });
  assert.deepEqual(await balance(y), { year: y, allowance: 10, used: since, asked: 0, remaining: 10 - since });
  const p = (await sara.get(`/attendance/leave/preview?first_day=${y}-02-01&last_day=${y}-02-20`)).data, n = count(`${y}-02-01`, `${y}-02-20`);
  assert.deepEqual([p.days, p.years[0].remaining], [n, 10 - since]);
  await ask(`${y}-02-01`, `${y}-02-20`);
  const waiting = () => lead.get('/attendance/team/today').then(r => r.data.waiting[0]);
  assert.deepEqual([(await waiting()).days, (await waiting()).over], [n, n - (10 - since)]);
  await root.patch('/users/' + id.sara, { annual_leave_days: 40 });
  assert.equal((await waiting()).over, 0);
  assert.equal((await balance(y)).remaining, 40 - since);
  assert.equal((await root.patch('/users/' + id.sara, { annual_leave_days: 367 })).data.error, 'invalid_field');
  await root.patch('/users/' + id.sara, { annual_leave_days: null });
  // other leave does not use it up; only days off is no leave; a holiday does not count
  const sick = await ask(`${y}-03-01`, `${y}-03-03`, 'sick');
  await lead.post(`/attendance/leave/${sick}/approve`);
  assert.equal((await balance(y)).used, since);
  const off = Array.from({ length: 7 }, (_, i) => `${y}-04-0${i + 1}`).find(d => new Date(d + 'T00:00:00Z').getUTCDay() === 5);
  assert.deepEqual(code(await sara.post('/attendance/leave', { type: 'annual', first_day: off, last_day: M.addDays(off, 1), send: true })), [400, 'leave_no_working_day']);
  await t.pool.query(`UPDATE calendar SET weekend = '{}'`);
  await set({ annual_days: 30 });
});

test('requests: drafts, overlaps, limits, taking back', async () => {
  const sara = await t.signIn('sara'), post = f => sara.post('/attendance/leave', { type: 'annual', send: true, ...f });
  const draft = (await sara.post('/attendance/leave', { type: 'annual', first_day: day(10), last_day: day(12) })).data.id;
  assert.equal((await lead.get('/attendance/team/today')).data.waiting.length, 0);
  assert.equal((await lead.get(`/attendance/team/people/${id.sara}`)).data.requests.length, 0);           // nobody else sees a draft
  assert.equal((await lead.post(`/attendance/leave/${draft}/approve`)).status, 404);
  assert.equal((await sara.patch('/attendance/leave/' + draft, { last_day: day(11), send: true })).status, 200);
  assert.deepEqual(code(await sara.patch('/attendance/leave/' + draft, { last_day: day(13) })), [409, 'leave_decided']);
  assert.deepEqual(code(await post({ first_day: day(11), last_day: day(14) })), [409, 'leave_overlap']);
  assert.equal((await post({ first_day: day(12), last_day: day(14) })).status, 201);
  const both = await Promise.all([1, 2].map(() => post({ first_day: day(20), last_day: day(21) })));
  assert.deepEqual(both.map(r => r.status).sort(), [201, 409]);
  for (const [f, e] of [[{ first_day: day(5), last_day: day(4) }, 'leave_dates'], [{ first_day: day(-91), last_day: day(-91) }, 'leave_too_old'], [{ first_day: day(30), last_day: day(500) }, 'leave_too_long'], [{ first_day: day(730), last_day: day(735) }, 'leave_too_far'], [{ type: 'party', first_day: day(5), last_day: day(5) }, 'invalid_field']]) assert.equal((await post(f)).data.error, e);
  // taken back while it waits, and when approved until it begins
  assert.equal((await sara.post(`/attendance/leave/${draft}/withdraw`)).status, 200);
  assert.deepEqual(code(await lead.post(`/attendance/leave/${draft}/approve`)), [409, 'leave_decided']);
  const begun = (await post({ first_day: day(-1), last_day: day(1), type: 'sick' })).data.id, next = (await post({ first_day: day(3), last_day: day(3) })).data.id;
  for (const x of [begun, next]) await lead.post(`/attendance/leave/${x}/approve`);
  assert.deepEqual(code(await sara.post(`/attendance/leave/${begun}/withdraw`)), [409, 'leave_started']);
  assert.equal((await sara.post(`/attendance/leave/${next}/withdraw`)).status, 200);
  assert.deepEqual(code(await lead.post(`/attendance/leave/${begun}/cancel`)), [400, 'field_required']);
  assert.equal((await lead.post(`/attendance/leave/${begun}/cancel`, { reason: 'came back' })).status, 200);
});

test('decisions: one wins, nobody decides their own, and each is news once', async () => {
  const sara = await t.signIn('sara'), admin2 = await t.signIn('admin2'), ask = async (c, n) => (await c.post('/attendance/leave', { type: 'annual', first_day: day(n), last_day: day(n), send: true })).data.id;
  const news = async c => (await c.get('/me/notifications')).data.rows.map(n => [n.kind, n.leave_status]);
  const a = await ask(sara, 5);
  assert.deepEqual([await news(lead), await news(root)], [[['leave_asked', 'asked']], []]);               // the direct manager, not every administrator
  const two = await Promise.all([lead.post(`/attendance/leave/${a}/approve`), admin2.post(`/attendance/leave/${a}/reject`, { reason: 'busy' })]);
  assert.deepEqual(two.map(r => r.status).sort(), [200, 409]);
  assert.deepEqual([(await news(lead)).length, (await news(sara)).length], [0, 1]);
  const b = await ask(sara, 6);
  await lead.post(`/attendance/leave/${b}/reject`, { reason: 'busy week' });
  const row = (await sara.get('/me/notifications')).data.rows[0];
  assert.deepEqual([row.kind, row.reason, row.actor, row.first_day, row.project_id], ['leave_rejected', 'busy week', 'lead name', day(6), null]);
  const c = await ask(sara, 7);
  await lead.post(`/attendance/leave/${c}/approve`); await lead.post(`/attendance/leave/${c}/cancel`, { reason: 'x' });
  assert.deepEqual((await news(sara))[0], ['leave_rejected', 'cancelled']);
  // without a direct manager the administrators hear of it; the lead cannot decide their own
  const own = await ask(lead, 8);
  assert.deepEqual([await news(root), await news(admin2)], [[['leave_asked', 'asked']], [['leave_asked', 'asked']]]);
  assert.equal((await lead.post(`/attendance/leave/${own}/approve`)).status, 403);
  // the news go with the right to decide
  const d = await ask(sara, 9);
  assert.equal((await news(lead)).length, 1);
  await root.patch('/users/' + id.sara, { manager_id: null });
  assert.equal((await news(lead)).length, 0);
  assert.equal((await lead.post(`/attendance/leave/${d}/approve`)).status, 404);
  await root.patch('/users/' + id.sara, { manager_id: id.lead });
  // what an email says: names and days, never the type
  const { newsMail } = await import('../src/services/mailtext.js'), { listNotifications } = await import('../src/services/notifications.js');
  const list = await listNotifications({ id: id.lead, is_system_admin: false });
  for (const lang of ['ar', 'en']) { const m = newsMail({ lang, brand: { color: '#171717' }, base: 'https://x.example' }, { full_name: 'x' }, list); assert.match(m.text, /sara name[^]*https:\/\/x\.example\/attendance\/team/); assert.doesNotMatch(m.html + m.text, /undefined|null|annual|سنوية/); }
});

test('corrections: with a reason, the original stays, never one\'s own', async () => {
  const sara = await t.signIn('sara'), p = await present('sara', '2026-05-04T08:00', '2026-05-04T11:00', false), url = '/attendance/team/presences/' + p, add = `/attendance/team/people/${id.sara}/presences`;
  const may = { start: '2026-05-04T08:00', end: '2026-05-04T15:00' };
  assert.equal((await sara.patch(url, { ...may, reason: 'x' })).status, 403);
  assert.equal((await root.patch('/attendance/settings/people/' + id.root, { followed: true })).status, 200);
  assert.equal((await root.post(`/attendance/team/people/${id.root}/presences`, { ...may, reason: 'x' })).status, 404);
  await root.patch('/attendance/settings/people/' + id.root, { followed: null });
  assert.deepEqual(code(await lead.patch(url, may)), [400, 'field_required']);
  assert.equal((await sara.put('/attendance/notes/2026-05-04', { note: 'forgot to sign out, left at 15:00' })).status, 200);
  assert.deepEqual(code(await sara.put('/attendance/notes/' + day(1), { note: 'x' })), [400, 'note_in_future']);
  assert.equal((await lead.patch(url, { ...may, reason: 'as in the note' })).status, 200);
  for (const [f, e] of [[{ start: '2026-05-04T14:00', end: '2026-05-04T16:00' }, 'presence_overlap'], [{ start: '2026-05-05T10:00', end: '2026-05-05T09:00' }, 'presence_times'], [{ start: '2026-05-05T08:00', end: '2026-05-06T09:00' }, 'presence_times'], [{ start: day(0) + 'T00:00', end: day(1) + 'T00:00' }, 'presence_times'],
    [{ start: '2026-05-05T08:00', end: null }, 'presence_times'], [{ start: '2026-05-05T25:00', end: null }, 'invalid_field']]) assert.equal((await lead.post(add, { ...f, reason: 'x' })).data.error, e);
  const made = await Promise.all([1, 2].map(() => lead.post(add, { start: '2026-05-05T09:00', end: '2026-05-05T10:00', reason: 'on site' })));
  assert.deepEqual(made.map(r => r.status).sort(), [201, 409]);
  const extra = made.find(r => r.status === 201).data.id;
  assert.equal((await lead.post(`/attendance/team/presences/${extra}/remove`, { reason: 'wrong day' })).status, 200);
  assert.equal((await lead.post(`/attendance/team/presences/${extra}/remove`, { reason: 'again' })).status, 404);
  for (const d of [(await lead.get(`/attendance/team/people/${id.sara}?month=2026-05`)).data, (await sara.get('/attendance/mine?month=2026-05')).data]) {
    const [four, five] = [d.days[3], d.days[4]];
    assert.deepEqual([four.minutes, four.unconfirmed_minutes, four.note], [420, 0, 'forgot to sign out, left at 15:00']);
    assert.deepEqual(four.changes.map(({ at: _, ...c }) => c), [{ by: 'lead name', reason: 'as in the note', before: { start: '2026-05-04T08:00', end: '2026-05-04T11:00', confirmed: false }, after: { ...may, confirmed: true } }]);
    assert.deepEqual([five.presences.length, five.minutes, five.changes.length], [0, 0, 2]);
  }
  const log = await all(`SELECT action, old_value, new_value FROM audit_log WHERE entity = 'presence' ORDER BY seq`);
  assert.deepEqual(log.map(x => x.action), ['update', 'create', 'remove']);
  assert.deepEqual([log[0].old_value.end, log[0].new_value.reason], ['2026-05-04 11:00', 'as in the note']);
  // one that is still open: the start can be corrected, and it can be ended
  await t.pool.query(`INSERT INTO presences(user_id, day, started_at) VALUES ($1, (now() AT TIME ZONE 'Europe/Berlin')::date, now())`, [id.omar]);
  const o = (await rows('omar'))[0], start = wall(o.started_at);
  assert.equal((await lead.patch('/attendance/team/presences/' + o.id, { start, end: null, reason: 'same' })).status, 200);
  assert.equal(await open('omar'), 1);
  assert.equal(+(await rows('omar'))[0].started_at, +o.started_at);
});

test('the Excel file of a month, and its row in the audit trail', async () => {
  await present('sara', '2026-05-04T08:00', '2026-05-04T16:30');
  await t.pool.query(`INSERT INTO attendance_notes(user_id, day, note) VALUES ($1, '2026-05-04', '=1+1')`, [id.sara]);
  const res = await fetch(`${t.base}/attendance/team/month.xlsx?month=2026-05&lang=en`, { headers: { cookie: lead.cookie() } }), b = Buffer.from(await res.arrayBuffer());
  assert.match(res.headers.get('content-disposition'), /attendance-2026-05\.xlsx/);
  const parts = [];
  for (let i = 0; b.readUInt32LE(i) === 0x04034b50;) { const n = b.readUInt16LE(i + 26), size = b.readUInt32LE(i + 18); parts.push([b.subarray(i + 30, i + 30 + n).toString(), inflateRawSync(b.subarray(i + 30 + n, i + 30 + n + size)).toString()]); i += 30 + n + size; }
  const sheets = parts.filter(([n]) => n.includes('worksheets')).map(([, x]) => x);
  assert.match(sheets[0], /sara name[^]*<v>8\.5<\/v>/);
  assert.match(sheets[1], /08:00[^]*16:30[^]*=1\+1/);
  assert.ok(!sheets.join().includes('other name') && !sheets.join().includes('<f>'));
  const a = await one(`SELECT username, label, new_value FROM audit_log WHERE entity = 'attendance' AND action = 'export'`);
  assert.deepEqual([a.username, a.label, a.new_value], ['lead', '2026-05', { rows: 3 }]);
  const { texts } = await import('../src/services/attendancemonth.js');
  assert.deepEqual(Object.keys(texts.ar), Object.keys(texts.en));
});

test('the direct manager of an account', async () => {
  const url = '/users/' + id.omar;
  assert.deepEqual(code(await root.patch(url, { manager_id: id.omar })), [400, 'manager_self']);
  assert.deepEqual(code(await root.patch(url, { manager_id: 999999 })), [400, 'manager_not_found']);
  await root.patch(url, { manager_id: id.sara }); await root.patch('/users/' + id.sara, { manager_id: id.omar });      // a circle is harmless
  assert.equal((await root.get(url)).data.user.manager, 'sara name');
  assert.deepEqual((await (await t.signIn('omar')).get('/attendance/team/today')).data.people.map(p => p.id), [id.sara]);
  for (const u of ['sara', 'omar']) await root.patch('/users/' + id[u], { manager_id: id.lead });
  const u = (await root.post('/users', { username: 'fresh', full_name: 'Fresh', manager_id: id.lead, annual_leave_days: 20 })).data.user;
  assert.deepEqual([u.manager_id, u.annual_leave_days], [id.lead, 20]);
});

test('the days off agreed in a project count for leave and for who is expected', async () => {
  const boss = await t.signIn('other'), c = await t.signIn('sara'), dow = d => new Date(d + 'T00:00:00Z').getUTCDay(), url = `/projects/${id.project}/members/${id.sara}/working-days`;
  const days = async () => (await c.get(`/attendance/leave/preview?first_day=${day(1)}&last_day=${day(7)}`)).data.days, full = await days();
  assert.equal(full, 7);
  assert.equal((await boss.put(url, { weekend: [dow(day(2)), dow(day(3))] })).status, 200);
  assert.equal(await days(), 5);
  assert.deepEqual(code(await c.post('/attendance/leave', { type: 'annual', first_day: day(2), last_day: day(3), send: true })), [400, 'leave_no_working_day']);
  await boss.put(url, { weekend: [dow('2026-05-05')] });
  await t.pool.query(`UPDATE app_settings SET value = value || '{"since":"2026-05-01"}' WHERE key = 'attendance'`);
  (await import('../src/services/settings.js')).forgetSettings();
  A.forgetSeen(); await A.sweep(at('2026-05-05T00:01'));
  const ids = (await all(`SELECT user_id FROM attendance_days WHERE day = '2026-05-05'`)).map(r => r.user_id);
  assert.ok(ids.includes(id.omar) && !ids.includes(id.sara), String(ids));
  await boss.put(url, { weekend: null });
});

test('turning it off ends what is open where people were last seen', async () => {
  const c = await t.signIn('sara');
  await t.pool.query(`UPDATE presences SET started_at = now() - interval '2 hours', seen_at = now() - interval '10 minutes'`);
  await set({ enabled: false });
  const [p] = await rows('sara');
  assert.ok(p.ended_at < new Date(Date.now() - 9 * 60_000) && !p.confirmed);
  await c.get('/me/tasks'); await c.post('/auth/logout'); await t.signIn('sara'); await A.sweep();
  assert.equal((await rows('sara')).length, 1);
});
