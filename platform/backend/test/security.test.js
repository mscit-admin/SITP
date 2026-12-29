import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PASSWORD, start } from './helper.js';

const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
let t, admin, rootId, aliId, totp, forgetSettings;
const login = (c, username, password = PASSWORD, ua = FIREFOX) => c.call('POST', '/auth/login', { username, password }, { 'user-agent': ua });
const open = async (username, ua) => { const c = t.client(); assert.equal((await login(c, username, PASSWORD, ua)).data.stage, 'done'); return c; };
const set = (f, confirm = true) => admin.patch('/security/policy', { ...f, ...(confirm ? { current_password: PASSWORD } : {}) });
const alive = async c => (await c.get('/projects')).status === 200;
const age = (username, column, interval) => t.pool.query(`UPDATE sessions SET ${column} = now() - $2::interval WHERE user_id = (SELECT id FROM users WHERE username = $1)`, [username, interval]);
const lastAudit = async () => (await t.pool.query('SELECT action, entity, entity_id, label, old_value, new_value FROM audit_log ORDER BY seq DESC LIMIT 1')).rows[0];

before(async () => {
  t = await start({ SESSION_TTL_HOURS: '12', SESSION_IDLE_MINUTES: '60', LOCK_MINUTES: '15' });
  ({ totp } = await import('../src/services/totp.js'));
  ({ forgetSettings } = await import('../src/services/settings.js'));
  rootId = await t.addUser('root', { admin: true });
  aliId = await t.addUser('ali');
  for (const u of ['sara', 'omar', 'huda']) await t.addUser(u);
});
beforeEach(async () => {
  await t.pool.query(`DELETE FROM app_settings; UPDATE sessions SET revoked_at = now();
    UPDATE users SET failed_attempts = 0, locked_until = NULL, last_failed_at = NULL, totp_enabled = false, totp_secret = NULL, totp_last_step = NULL`);
  forgetSettings();
  admin = await open('root');
});
after(() => t.stop());

test('defaults come from the environment file; administrators only', async () => {
  const d = (await admin.get('/security/policy')).data;
  assert.deepEqual(d.policy, { mfa_mode: 'optional', session_hours: 12, idle_minutes: 60, max_failed_logins: 3, lock_minutes: 15, password_min: 10, password_min_admin: 12 });
  assert.deepEqual(d.without_2fa, { everyone: 5, admins: 1 });
  const c = await open('ali');
  for (const [m, p, b] of [['GET', '/policy'], ['PATCH', '/policy', { idle_minutes: 30 }], ['GET', '/sessions'], ['DELETE', '/sessions'], ['DELETE', '/sessions/user/' + rootId], ['DELETE', '/sessions/' + 'a'.repeat(32)]]) {
    assert.equal((await c.call(m, '/security' + p, b)).status, 403, m + p);
  }
  assert.ok(await alive(admin));
});

test('ranges are enforced by the server', async () => {
  for (const f of [{ mfa_mode: 'off' }, { session_hours: 0 }, { session_hours: 169 }, { session_hours: '8' }, { idle_minutes: 4 }, { idle_minutes: 1441 }, { max_failed_logins: 2 }, { max_failed_logins: 21 },
    { lock_minutes: 4 }, { lock_minutes: 1441 }, { password_min: 9 }, { password_min: 33 }, { password_min_admin: 11 }, { password_min_admin: 33 }, { password_min: 14 }]) {
    assert.equal((await set(f)).data.error, 'invalid_field', JSON.stringify(f));
  }
  assert.equal((await set({ bcrypt_rounds: 4 })).data.error, 'unknown_field');
  assert.equal((await t.pool.query('SELECT count(*)::int AS n FROM app_settings')).rows[0].n, 0);
});

test('tightening needs no password, loosening does; a wrong one counts as a failed attempt', async () => {
  const tight = { mfa_mode: 'admins', session_hours: 8, idle_minutes: 30, lock_minutes: 60, password_min: 12, password_min_admin: 16 };
  assert.equal((await set(tight, false)).status, 200);
  assert.deepEqual((await lastAudit()).new_value, tight);
  for (const f of [{ mfa_mode: 'optional' }, { session_hours: 9 }, { idle_minutes: 31 }, { max_failed_logins: 4 }, { lock_minutes: 59 }, { password_min: 11 }, { password_min_admin: 15 }, { session_hours: 4, idle_minutes: 40 }]) {
    assert.deepEqual((await set(f, false)).data, { error: 'field_required', field: 'current_password' }, JSON.stringify(f));
    assert.equal((await admin.patch('/security/policy', { ...f, current_password: 'nope' })).data.error, 'wrong_password');
    await t.pool.query('UPDATE users SET failed_attempts = 0, last_failed_at = NULL');
  }
  const { policy } = (await admin.get('/security/policy')).data;
  assert.deepEqual(policy, { ...tight, max_failed_logins: 3 });
  assert.equal((await set({ mfa_mode: 'optional' })).status, 200);
  const row = await lastAudit();
  assert.deepEqual([row.entity, row.label, row.old_value, row.new_value], ['settings', 'security', { mfa_mode: 'admins' }, { mfa_mode: 'optional' }]);
  assert.ok(!JSON.stringify((await t.pool.query('SELECT * FROM audit_log')).rows).includes(PASSWORD));
  for (let i = 0; i < 3; i++) await admin.patch('/security/policy', { session_hours: 24, current_password: 'guess' });
  assert.equal(await alive(admin), false, 'guessing from a stolen session ends it');
});

test('loosening asks for the code too when the administrator has 2FA', async () => {
  const { secret } = (await admin.post('/auth/2fa/setup', { current_password: PASSWORD })).data;
  await admin.post('/auth/2fa/enable', { code: totp(secret) });
  assert.equal((await set({ session_hours: 24 })).data.error, 'mfa_code_required');
  assert.equal((await admin.patch('/security/policy', { session_hours: 24, current_password: PASSWORD, code: totp(secret, Date.now() + 30_000) })).status, 200);
});

test('two-step for everyone: users without it are signed out and enrol at the next sign-in; the administrator stays', async () => {
  const ali = await open('ali'), omar = await open('omar'), second = await open('root');
  const { secret } = (await omar.post('/auth/2fa/setup', { current_password: PASSWORD })).data;
  await omar.post('/auth/2fa/enable', { code: totp(secret) });
  assert.equal((await admin.get('/security/policy')).data.without_2fa.everyone, 4);
  assert.equal((await set({ mfa_mode: 'admins' }, false)).status, 200);
  assert.deepEqual([await alive(ali), await alive(second), await alive(admin)], [true, false, true]);
  assert.equal((await set({ mfa_mode: 'required' }, false)).status, 200);
  assert.deepEqual([await alive(ali), await alive(omar), await alive(admin)], [false, true, true]);
  assert.deepEqual((await lastAudit()).new_value, { mfa_mode: 'required', sessions_ended: 1 });
  assert.equal((await login(ali, 'ali')).data.stage, 'enroll');
  assert.equal((await omar.get('/auth/me')).data.user.mfa_required, true);
  assert.equal((await omar.post('/auth/2fa/disable', { current_password: PASSWORD, code: '000000' })).data.error, 'mfa_required_by_policy');
  assert.equal((await login(t.client(), 'root')).data.stage, 'enroll', 'the administrator can still sign in, and enrols');
  await set({ mfa_mode: 'optional' });
  assert.equal((await login(t.client(), 'ali')).data.stage, 'done');
});

test('session length and idle time: open sessions follow, and stay ended when the rule is loosened again', async () => {
  const c = await open('ali');
  await age('ali', 'created_at', '3 hours');
  assert.ok(await alive(c));
  await set({ session_hours: 2 }, false);
  assert.equal(await alive(c), false);
  const d = t.client(), r = await login(d, 'sara');
  assert.match(r.headers.get('set-cookie'), /Max-Age=7200;/);
  const left = (await t.pool.query(`SELECT round(extract(epoch FROM expires_at - now()) / 60)::int AS m FROM sessions ORDER BY created_at DESC LIMIT 1`)).rows[0].m;
  assert.equal(left, 120);
  await age('sara', 'last_seen_at', '20 minutes');
  await set({ idle_minutes: 10 }, false);
  await set({ idle_minutes: 60, session_hours: 24 });
  assert.deepEqual([await alive(c), await alive(d)], [false, false]);
  const e = await open('huda');
  await age('huda', 'last_seen_at', '50 minutes');
  assert.ok(await alive(e));
});

test('failed attempts and the longest pause', async () => {
  await set({ max_failed_logins: 4, lock_minutes: 5 });
  const locked = async () => (await t.pool.query(`SELECT locked_until, round(extract(epoch FROM locked_until - now()) / 60)::int AS m FROM users WHERE username = 'ali'`)).rows[0];
  for (let i = 0; i < 3; i++) await login(t.client(), 'ali', 'wrong');
  assert.equal((await locked()).locked_until, null);
  await login(t.client(), 'ali', 'wrong');
  assert.equal((await locked()).m, 1);
  await t.pool.query(`UPDATE users SET failed_attempts = 12, locked_until = NULL WHERE username = 'ali'`);
  await login(t.client(), 'ali', 'wrong');
  assert.equal((await locked()).m, 5);
});

test('password length: at the next change, on screen and in create-admin', async () => {
  await set({ password_min: 14, password_min_admin: 18 }, false);
  const c = await open('sara'), change = (x, p) => x.post('/auth/change-password', { current_password: PASSWORD, new_password: p });
  assert.equal((await c.get('/auth/me')).data.user.password_min, 14);
  assert.equal((await admin.get('/auth/me')).data.user.password_min, 18);
  assert.deepEqual((await change(c, 'Nightjar-2026')).data.reasons, ['too_short']);
  assert.equal((await change(c, 'Nightjar-2026q')).status, 200);
  assert.deepEqual((await change(admin, 'Nightjar-2026-xyz')).data.reasons, ['too_short']);
  const create = pw => new Promise(done => {
    const p = execFile(process.execPath, ['scripts/create-admin.js', 'chief', 'The Chief', ...(pw ? ['--password-stdin'] : [])],
      { cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env }, (e, out) => done({ code: e?.code ?? 0, out }));
    p.stdin.end(pw ? pw + '\n' : '');
  });
  assert.equal((await create('Harbour-5521-x')).code, 2);
  assert.equal((await create('Harbour-5521-x-Lighthouse')).code, 0);
  assert.equal((await login(t.client(), 'chief', 'Harbour-5521-x-Lighthouse')).data.stage, 'done');
  assert.match((await create(null)).out, /temporary password: \S{16}/);
  await t.pool.query(`UPDATE users SET is_active = false WHERE username = 'chief'`);
  await t.pool.query(`UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE username = 'ali') WHERE username = 'sara'`);
});

test('active sessions: readable, without the id; end one, a user, everybody else', async () => {
  const phone = await open('ali', IPHONE), pc = await open('ali'), sara = await open('sara', 'curl/8');
  const list = async () => (await admin.get('/security/sessions')).data.sessions;
  let all = await list();
  assert.deepEqual(all.map(s => [s.username, s.device, s.current]).sort(), [['ali', 'Firefox 162 · Windows', false], ['ali', 'Safari 26 · iPhone', false], ['root', 'Firefox 162 · Windows', true], ['sara', null, false]]);
  assert.deepEqual(Object.keys(all[0]).sort(), ['created_at', 'current', 'device', 'full_name', 'ip', 'last_seen_at', 'pending', 'ref', 'user_id', 'username']);
  const ids = (await t.pool.query('SELECT id FROM sessions')).rows.map(r => r.id), sent = JSON.stringify(all);
  assert.ok(ids.every(i => !sent.includes(i) && all.every(s => !i.includes(s.ref))));

  const target = all.find(s => s.device?.includes('iPhone')), mine = all.find(s => s.current);
  assert.equal((await admin.del('/security/sessions/' + target.ref)).status, 200);
  assert.deepEqual([await alive(phone), await alive(pc)], [false, true]);
  assert.deepEqual(await lastAudit(), { action: 'end', entity: 'session', entity_id: aliId, label: 'ali', old_value: { device: 'Safari 26 · iPhone', ip: '127.0.0.1' }, new_value: null });
  for (const ref of [target.ref, mine.ref, ids[0], 'x']) assert.equal((await admin.del('/security/sessions/' + ref)).status, 404);

  const pending = t.client();
  await set({ mfa_mode: 'required' }, false);
  await login(pending, 'ali');
  all = await list();
  assert.equal(all.find(s => s.username === 'ali').pending, true);
  assert.equal((await admin.del('/security/sessions/user/' + aliId)).data.ended, 1);
  assert.equal((await pending.post('/auth/2fa/setup')).status, 401);
  assert.equal((await admin.del('/security/sessions/user/999')).status, 404);
  await set({ mfa_mode: 'optional' });

  const others = [await open('sara'), await open('huda'), await open('root')];
  assert.equal((await admin.del('/security/sessions')).data.ended, 3);
  assert.deepEqual([await alive(sara), ...await Promise.all(others.map(alive)), await alive(admin)], [false, false, false, false, true]);
  assert.deepEqual([(await lastAudit()).entity, (await lastAudit()).new_value], ['all_sessions', { sessions_ended: 3 }]);
  assert.equal((await admin.del('/security/sessions')).data.ended, 0);
});

test('own sessions: only mine, end the others, recorded', async () => {
  const a = await open('ali'), b = await open('ali', IPHONE), c = await open('ali'), sara = await open('sara');
  const mine = (await a.get('/auth/sessions')).data.sessions, hers = (await sara.get('/auth/sessions')).data.sessions;
  assert.deepEqual([mine.length, hers.length, mine.filter(s => s.current).length], [3, 1, 1]);
  assert.ok(!('user_id' in mine[0]));
  for (const x of [hers[0].ref, mine.find(s => s.current).ref]) assert.equal((await a.del('/auth/sessions/' + x)).status, 404);
  assert.ok(await alive(sara));
  assert.equal((await a.del('/auth/sessions/' + mine.find(s => s.device.includes('iPhone')).ref)).status, 200);
  assert.deepEqual([await alive(b), await alive(c)], [false, true]);
  assert.equal((await a.del('/auth/sessions')).data.ended, 1);
  assert.deepEqual([await alive(a), await alive(c), await alive(sara), await alive(admin)], [true, false, true, true]);
  const log = (await t.pool.query('SELECT event, username, detail FROM auth_log ORDER BY seq DESC LIMIT 2')).rows;
  assert.deepEqual(log, [{ event: 'other_sessions_ended', username: 'ali', detail: { sessions_ended: 1 } }, { event: 'session_ended', username: 'ali', detail: { ip: '127.0.0.1', device: 'Safari 26 · iPhone' } }]);
  assert.equal((await t.client().get('/auth/sessions')).status, 401);
});
