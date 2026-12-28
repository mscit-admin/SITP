import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PASSWORD, start } from './helper.js';

let t, totp;
const login = (c, username, password = PASSWORD) => c.post('/auth/login', { username, password });
const code = (secret, steps = 0) => totp(secret, Date.now() + steps * 30_000);
const lastEvents = async n => (await t.pool.query('SELECT event FROM auth_log ORDER BY seq DESC LIMIT $1', [n])).rows.map(r => r.event);

before(async () => {
  t = await start({ MFA_MODE: 'admins' });
  ({ totp } = await import('../src/services/totp.js'));
  for (const u of ['ali', 'sara', 'omar', 'huda']) await t.addUser(u);
  await t.addUser('newbie', { mustChange: true });
  await t.addUser('root', { admin: true });
  await t.pool.query(`UPDATE users SET email='Ali@example.ly' WHERE username='ali'`);
});
after(() => t.stop());

test('nothing is served without a sign-in; changes need the request header', async () => {
  const c = t.client();
  for (const p of ['/projects', '/users', '/audit']) assert.equal((await c.get(p)).status, 401);
  assert.equal((await c.call('POST', '/auth/login', { username: 'ali', password: PASSWORD }, { 'x-requested-with': '' })).data.error, 'csrf_rejected');
  assert.equal((await c.get('/health')).status, 200);
});

test('sign-in by username or e-mail; unknown, wrong and disabled look the same', async () => {
  assert.equal((await login(t.client(), ' ALI ')).data.stage, 'done');
  assert.equal((await login(t.client(), 'ali@EXAMPLE.ly')).data.stage, 'done');
  await t.pool.query(`UPDATE users SET is_active=false WHERE username='huda'`);
  for (const [u, p] of [['ali', 'wrong'], ['nobody', PASSWORD], ['huda', PASSWORD]]) {
    const r = await login(t.client(), u, p);
    assert.deepEqual([r.status, r.data], [401, { error: 'invalid_credentials' }]);
  }
});

test('the cookie: http-only, strict, new at every sign-in; sign-out ends the session on the server', async () => {
  const c = t.client(), r = await login(c, 'ali');
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const first = c.cookie();
  await login(c, 'ali');
  const second = c.cookie();
  assert.notEqual(first, second);
  const replay = t.client();
  replay.setCookie(first);
  assert.equal((await replay.get('/projects')).status, 401);
  await c.post('/auth/logout');
  replay.setCookie(second);
  assert.equal((await replay.get('/projects')).status, 401);
});

test('repeated failures pause the account, also for the right password; idle sessions end', async () => {
  const c = await t.signIn('sara');
  for (let i = 0; i < 3; i++) await login(t.client(), 'sara', 'wrong');
  assert.equal((await login(t.client(), 'sara')).status, 401);
  assert.deepEqual((await lastEvents(1)), ['login_while_paused']);
  assert.equal((await c.get('/projects')).status, 200, 'an open session goes on');
  await t.pool.query(`UPDATE users SET locked_until=now() - interval '1 second' WHERE username='sara'`);
  assert.equal((await login(t.client(), 'sara')).data.stage, 'done');
  await t.pool.query(`UPDATE sessions SET last_seen_at=now() - interval '2 hours'`);
  assert.equal((await c.get('/projects')).status, 401);
});

test('administrators must enrol in 2FA; codes work once; recovery codes work once', async () => {
  const c = t.client();
  assert.equal((await login(c, 'root')).data.stage, 'enroll');
  assert.equal((await c.get('/projects')).data.error, 'mfa_required');
  assert.deepEqual(Object.keys((await c.get('/auth/me')).data.user).sort(), ['language', 'username']);
  const { secret } = (await c.post('/auth/2fa/setup')).data;
  assert.equal((await c.post('/auth/2fa/enable', { code: '000000' })).data.error, 'invalid_code');
  const used = code(secret), { recovery_codes: rc } = (await c.post('/auth/2fa/enable', { code: used })).data;
  assert.equal(rc.length, 10);
  assert.equal((await c.get('/users')).status, 200);
  const stored = (await t.pool.query(`SELECT totp_secret FROM users WHERE username='root'`)).rows[0].totp_secret;
  assert.ok(!stored.includes(secret));

  const d = t.client();
  assert.equal((await login(d, 'root')).data.stage, 'verify');
  assert.equal((await d.get('/users')).data.error, 'mfa_required');
  assert.equal((await d.post('/auth/2fa/setup')).data.error, 'mfa_required', 'a pending sign-in cannot replace the secret');
  assert.equal((await d.post('/auth/2fa/verify', { code: used })).data.error, 'invalid_code', 'replay');
  assert.equal((await d.post('/auth/2fa/verify', { code: code(secret, 1) })).data.stage, 'done');
  assert.equal((await d.get('/users')).status, 200);

  const e = t.client();
  await login(e, 'root');
  assert.equal((await e.post('/auth/2fa/verify', { recovery_code: rc[0].toUpperCase() })).data.stage, 'done');
  const f = t.client();
  await login(f, 'root');
  assert.equal((await f.post('/auth/2fa/verify', { recovery_code: rc[0] })).data.error, 'invalid_code');
  assert.equal((await e.post('/auth/2fa/disable', { current_password: PASSWORD, recovery_code: rc[1] })).data.error, 'mfa_required_by_policy');
});

test('2FA by choice: the password is asked again, and turning it off needs a code', async () => {
  const c = await t.signIn('omar');
  assert.equal((await c.post('/auth/2fa/setup', { current_password: 'wrong' })).data.error, 'wrong_password');
  const { secret } = (await c.post('/auth/2fa/setup', { current_password: PASSWORD })).data;
  const { recovery_codes: rc } = (await c.post('/auth/2fa/enable', { code: code(secret) })).data;
  assert.equal((await c.post('/auth/2fa/disable', { current_password: PASSWORD })).data.error, 'mfa_code_required');
  const fresh = (await c.post('/auth/2fa/recovery-codes', { current_password: PASSWORD, recovery_code: rc[0] })).data.recovery_codes;
  assert.equal((await c.post('/auth/2fa/disable', { current_password: PASSWORD, recovery_code: rc[1] })).data.error, 'invalid_code', 'old codes are gone');
  assert.equal((await c.post('/auth/2fa/disable', { current_password: PASSWORD, recovery_code: fresh[0] })).status, 200);
  assert.equal((await login(t.client(), 'omar')).data.stage, 'done');
});

test('a password set by an administrator must be changed first; other sessions end', async () => {
  const c = await t.signIn('newbie'), other = await t.signIn('newbie');
  assert.equal((await c.get('/projects')).data.error, 'password_change_required');
  const change = p => c.post('/auth/change-password', { current_password: PASSWORD, new_password: p });
  assert.deepEqual((await change('Password12')).data, { error: 'weak_password', reasons: ['common'] });
  assert.equal((await change(PASSWORD)).data.error, 'weak_password');
  assert.equal((await change('Nightjar-2026q')).status, 200);
  assert.equal((await c.get('/projects')).status, 200);
  assert.equal((await other.get('/projects')).status, 401);
});

test('guessing the password from a stolen session ends that session', async () => {
  const c = await t.signIn('ali');
  for (let i = 0; i < 3; i++) await c.post('/auth/change-password', { current_password: 'guess' + i, new_password: 'x' });
  assert.equal((await c.get('/projects')).status, 401);
});
