import assert from 'node:assert/strict';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, beforeEach, test } from 'node:test';
import { PASSWORD, start } from './helper.js';

// A mail server that accepts everything into `box`, or refuses the sender with `refuse`; `hold` keeps it from answering.
const box = [];
let refuse = null, hold = null;
const smtp = net.createServer(socket => {
  let data = null, buffer = '';
  const say = s => socket.write(s + '\r\n');
  socket.on('error', () => {});
  say('220 test');
  socket.on('data', async d => {
    buffer += d;
    for (let i; (i = buffer.indexOf('\r\n')) >= 0;) {
      const line = buffer.slice(0, i), word = line.slice(0, 4).toUpperCase();
      buffer = buffer.slice(i + 2);
      if (data) { if (line === '.') { box.push(data.join('\r\n')); data = null; say('250 ok'); } else data.push(line); }
      else if (word === 'MAIL') { await hold; say(refuse ?? '250 ok'); }
      else if (word === 'DATA') { data = []; say('354 go'); }
      else say(word === 'QUIT' ? '221 bye' : '250 ok');
    }
  });
});
const text = raw => { const p = /text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(raw), qp = /quoted-printable/i.test(p[0]);
  return qp ? Buffer.from(p[1].replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8') : /base64/.test(p[0]) ? Buffer.from(p[1], 'base64').toString('utf8') : p[1]; };
const token = raw => /set-password#([\w-]{43})/.exec(text(raw))[1];

let t, admin, ids, hash;
const sql = async (q, v) => (await t.pool.query(q, v)).rows;
const log = () => sql(`SELECT username, event, success, detail FROM auth_log WHERE event LIKE 'forgot%' ORDER BY seq`);
// Asks for each name, one after the other, and waits for the work behind the answers: each request leaves one row in the log.
async function ask(...names) {
  const answers = [], rows = [];
  for (const username of names) {
    const n = (await log()).length;
    answers.push(await t.client().post('/auth/forgot', { username }));
    rows.push(await settled(n + 1));
  }
  return { answers, rows, row: rows.at(-1) };
}
async function settled(rows) {
  for (let i = 0; i < 400; i++) { const l = await log(); if (l.length >= rows) return l.at(-1); await sleep(10); }
  throw new Error('the requests were not dealt with');
}
const mail = f => admin.patch('/email', { ...f, current_password: PASSWORD });
const past = minutes => sql(`UPDATE users SET forgot_sent = ARRAY(SELECT x - make_interval(mins => $1) FROM unnest(forgot_sent) x)`, [minutes]);
const choose = (raw, new_password = PASSWORD + 'x') => t.client().post('/auth/link/password', { token: token(raw), new_password });

before(async () => {
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  t = await start();
  ids = { root: await t.addUser('root', { admin: true }) };
  for (const u of ['ali', 'sara', 'gone', 'nomail', 'fresh', 'chief']) ids[u] = await t.addUser(u, { admin: u === 'chief' });
  admin = await t.signIn('root');
  hash = (await sql(`SELECT password_hash AS h FROM users WHERE username = 'ali'`))[0].h;
});
beforeEach(async () => {
  refuse = hold = null;
  await sql(`UPDATE users SET email = CASE WHEN username <> 'nomail' THEN username || '@org.ly' END, language = 'en', forgot_sent = '{}', is_active = username <> 'gone', password_hash = $1, totp_enabled = false,
    failed_attempts = 0, locked_until = NULL, last_login_at = CASE WHEN username <> 'fresh' THEN now() END, is_system_admin = username IN ('root', 'chief')`, [hash]);
  await sql('DELETE FROM password_links');
  assert.equal((await mail({ host: '127.0.0.1', port: smtp.address().port, security: 'none', from_address: 'pmp@org.ly', base_url: 'https://pmp.org.ly', enabled: true })).status, 200);
  box.length = 0;
});
after(async () => { await t.stop(); smtp.close(); });

test('the answer is the same for everyone, and does not wait for the work', async () => {
  await sql(`UPDATE users SET forgot_sent = ARRAY[now()] WHERE username = 'sara'`);
  const names = ['ali', 'ALI@org.ly', 'sara', 'gone', 'nomail', 'fresh', 'chief', 'nobody', 'nobody@org.ly', "x' OR 1=1 --"];
  const { answers, rows } = await ask(...names);
  const seen = answers.map(r => JSON.stringify([r.status, r.data, [...r.headers].filter(([k]) => !['date', 'ratelimit', 'ratelimit-policy'].includes(k))]));
  assert.equal(new Set(seen).size, 1, seen.join('\n'));
  assert.deepEqual([answers[0].status, answers[0].data], [200, { ok: true }]);
  assert.deepEqual(rows.map(r => r.detail?.reason ?? r.event), ['forgot_link_sent', 'forgot_too_often', 'forgot_too_often', 'user_disabled', 'user_without_email', 'forgot_link_sent', 'admin_without_2fa', ...Array(3).fill('forgot_unknown_user')]);
  assert.equal(box.length, 2);
  // a mail server that does not answer, and one that refuses, change nothing for the visitor, also at the next sign-in
  await past(6);
  let go;
  hold = new Promise(r => { go = r; });
  refuse = '550 no';
  const n = (await log()).length, r = await t.client().post('/auth/forgot', { username: 'ali' });
  assert.deepEqual([r.status, r.data], [200, { ok: true }]);
  assert.equal((await t.client().post('/auth/login', { username: 'ali', password: PASSWORD })).data.stage, 'done');
  assert.equal((await log()).length, n);
  go();
  assert.deepEqual(await settled(n + 1), { username: 'ali', event: 'forgot_refused', success: false, detail: { reason: 'mail_refused' } });
  assert.equal((await sql('SELECT 1 FROM password_links WHERE user_id = $1', [ids.ali])).length, 0);
  await mail({ enabled: false });
  assert.deepEqual((await ask('sara')).answers[0].data, { ok: true });
  assert.equal((await log()).at(-1).detail.reason, 'email_off');
});

test('what is not a name is refused, the same way for all', async () => {
  for (const b of [{}, { username: '' }, { username: 5 }, { username: 'a'.repeat(201) }, { username: 'ali', more: 1 }]) assert.equal((await t.client().post('/auth/forgot', b)).status, 400, JSON.stringify(b));
  assert.equal((await t.client().call('POST', '/auth/forgot', { username: 'ali' }, { 'x-requested-with': '' })).status, 403);
  assert.equal(box.length, 0);
});

test('an unknown name is not stored anywhere', async () => {
  await ask('My-Secret-Word1');
  assert.deepEqual((await log()).at(-1), { username: null, event: 'forgot_unknown_user', success: false, detail: null });
  assert.equal((await sql(`SELECT 1 FROM auth_log l WHERE l::text ILIKE '%secret-word%'`)).length, 0);
});

test('the link: own words, one hour, once; the old password works until then, other sessions end after', async () => {
  const c = await t.signIn('ali');
  assert.deepEqual((await ask('Ali@Org.ly')).row, { username: 'ali', event: 'forgot_link_sent', success: true, detail: null });
  assert.match(box[0], /Subject: New password requested in/);
  assert.match(text(box[0]), /Someone asked for a new password[\s\S]*If it was not you, ignore this email and nothing changes/);
  assert.ok(!/administrator/i.test(text(box[0])));
  assert.equal((await admin.get('/email')).data.log[0].kind, 'forgot');
  const minutes = (await sql('SELECT extract(epoch FROM expires_at - now())::int / 60.0 AS m FROM password_links'))[0].m;
  assert.ok(minutes > 58 && minutes <= 60, String(minutes));
  assert.equal((await c.get('/projects')).status, 200);
  await t.signIn('ali');
  assert.equal((await choose(box[0])).status, 200);
  assert.equal((await choose(box[0], PASSWORD + 'y')).data.error, 'link_invalid');
  assert.equal((await c.get('/projects')).status, 401);
  assert.equal((await t.client().post('/auth/login', { username: 'ali', password: PASSWORD })).status, 401);
  assert.equal((await t.client().post('/auth/login', { username: 'ali', password: PASSWORD + 'x' })).data.stage, 'done');
  // too late
  await past(6);
  await ask('ali');
  await sql(`UPDATE password_links SET expires_at = expires_at - interval '1 hour'`);
  assert.equal((await choose(box[1], PASSWORD + 'y')).data.error, 'link_invalid');
  // in Arabic
  await sql(`UPDATE users SET language = 'ar' WHERE username = 'sara'`);
  await ask('sara');
  assert.match(text(box[2]), /طلب أحدهم كلمة مرور جديدة[\s\S]*إن لم تطلبها فتجاهل هذه الرسالة/);
});

test('two-step verification is still asked for', async () => {
  await sql(`UPDATE users SET totp_enabled = true WHERE username = 'ali'`);
  await ask('ali');
  assert.equal((await choose(box[0])).status, 200);
  assert.equal((await t.client().post('/auth/login', { username: 'ali', password: PASSWORD + 'x' })).data.stage, 'verify');
});

test('at most one email in five minutes and five in a day, also for requests of the same moment', async () => {
  const n = (await log()).length;
  await Promise.all(Array.from({ length: 8 }, (_, i) => t.client().post('/auth/forgot', { username: i % 2 ? 'ali' : 'ali@org.ly' })));
  await settled(n + 8);
  assert.equal(box.length, 1);
  await past(4);
  assert.equal((await ask('ali')).row.detail.reason, 'forgot_too_often');
  assert.equal((await ask('sara')).row.event, 'forgot_link_sent');                          // each account for itself
  for (let i = 0; i < 4; i++) { await past(6); assert.equal((await ask('ali')).row.event, 'forgot_link_sent', String(i)); }
  await past(60);
  assert.equal((await ask('ali')).row.detail.reason, 'forgot_too_often');
  assert.equal(box.length, 6);
  // the last link is the one that works
  assert.equal((await choose(box[0])).data.error, 'link_invalid');
  assert.equal((await choose(box[5])).status, 200);
  await past(24 * 60);
  assert.equal((await ask('ali')).row.event, 'forgot_link_sent');
  assert.equal((await sql(`SELECT cardinality(forgot_sent) AS n FROM users WHERE username = 'ali'`))[0].n, 1);      // the old ones are not kept
});

test('administrators: only with two-step verification, also when they become one after asking', async () => {
  assert.equal((await ask('chief')).row.detail.reason, 'admin_without_2fa');
  assert.equal(box.length, 0);
  await sql(`UPDATE users SET totp_enabled = true WHERE username = 'chief'`);
  assert.equal((await ask('chief')).row.event, 'forgot_link_sent');
  await sql(`UPDATE users SET totp_enabled = false WHERE username = 'chief'`);
  assert.equal((await choose(box[0])).data.error, 'link_invalid');
  await ask('ali');
  assert.equal((await admin.patch(`/users/${ids.ali}`, { is_system_admin: true })).status, 200);
  assert.equal((await t.client().post('/auth/link', { token: token(box[1]) })).data.error, 'link_invalid');
  assert.equal((await choose(box[1])).data.error, 'link_invalid');
  // another administrator is their way
  assert.equal((await admin.post(`/users/${ids.ali}/send-link`)).status, 200);
  assert.equal((await choose(box[2])).status, 200);
});

test('an unused invitation stays as it is; without one it is sent again', async () => {
  assert.equal((await admin.post(`/users/${ids.fresh}/send-link`)).status, 200);
  const kept = await sql('SELECT * FROM password_links');
  assert.equal((await ask('fresh')).row.detail.reason, 'invitation_open');
  assert.deepEqual(await sql('SELECT * FROM password_links'), kept);
  assert.equal(box.length, 1);
  assert.equal((await t.client().post('/auth/link', { token: token(box[0]) })).status, 200);
  await sql('UPDATE password_links SET expires_at = now()');
  assert.equal((await ask('fresh')).row.event, 'forgot_link_sent');
  assert.match(box[1], /Subject: Your account in/);
  assert.equal((await admin.get('/email')).data.log[0].kind, 'invite');
  assert.ok((await sql(`SELECT expires_at > now() + interval '71 hours' AS long FROM password_links`))[0].long);
  assert.equal((await choose(box[1])).status, 200);
});

test('a disabled account: no link, and the one before does not work', async () => {
  await ask('ali');
  await sql(`UPDATE users SET is_active = false WHERE username = 'ali'`);
  assert.equal((await choose(box[0])).data.error, 'link_invalid');
  assert.equal((await ask('ali')).row.detail.reason, 'user_disabled');
  assert.equal(box.length, 1);
});

test('the sign-in page is told only whether to offer it', async () => {
  assert.deepEqual((await t.client().get('/auth/me')).data, { stage: 'signed_out', forgot: true });
  await mail({ enabled: false });
  assert.deepEqual((await t.client().get('/auth/me')).data, { stage: 'signed_out', forgot: false });
});

test('every reason in the log has its words', async () => {
  const page = await import('../../frontend/src/i18n/admin/forgot.js'), email = await import('../../frontend/src/i18n/admin/email.js');
  assert.deepEqual(Object.keys(page.ar).sort(), Object.keys(page.en).sort());
  for (const r of ['user_disabled', 'user_without_email', 'admin_without_2fa', 'email_off', 'invitation_open', 'forgot_too_often']) for (const l of ['ar', 'en']) assert.ok(page[l]['err_' + r] ?? email[l]['err_' + r], r);
});
