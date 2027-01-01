import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { after, before, beforeEach, test } from 'node:test';
import { PASSWORD, start } from './helper.js';

// A mail server of a few lines. answer: { RCPT: '550 no' } changes a reply; `box` holds what was accepted.
const box = [], answer = {};
const session = socket => {
  let data = null, buffer = '', to = [];
  const say = s => socket.write(s + '\r\n');
  socket.on('error', () => {});
  say('220 test');
  socket.on('data', d => {
    buffer += d;
    for (let i; (i = buffer.indexOf('\r\n')) >= 0;) {
      const line = buffer.slice(0, i), word = line.slice(0, 4).toUpperCase();
      buffer = buffer.slice(i + 2);
      if (data) { if (line === '.') { if (!answer.TEXT) box.push({ to, raw: data.join('\r\n') }); data = null; to = []; say(answer.TEXT ?? '250 ok'); } else data.push(line); }
      else if (answer[word]) say(answer[word]);
      else if (word === 'EHLO') say('250 test');
      else if (word === 'RCPT') { to.push(line.match(/<(.*)>/)[1]); say('250 ok'); }
      else if (word === 'DATA') { data = []; say('354 go'); }
      else say(word === 'QUIT' ? '221 bye' : '250 ok');
    }
  });
};
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s)));
const text = m => { const part = /text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(m.raw), qp = /quoted-printable/i.test(part[0]);
  return Buffer.from(qp ? part[1].replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : part[1], qp ? 'latin1' : /base64/.test(part[0]) ? 'base64' : 'utf8').toString('utf8'); };
const token = m => /set-password#([\w-]{43})/.exec(text(m))[1];

let t, admin, smtp, secure, dir, mail, mailer, texts, forget, ali, aliId, saraId, p, task;
const on = { host: '127.0.0.1', security: 'none', from_address: 'pmp@org.ly', base_url: 'https://pmp.org.ly/x', enabled: true, digest_hour: 0 };
const save = (f, confirm = true) => admin.patch('/email', { ...f, ...(confirm ? { current_password: PASSWORD } : {}) });
const later = m => Date.now() + m * 60_000;
const sql = (q, v) => t.pool.query(q, v);

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-mail-'));
  const f = n => path.join(dir, n);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', f('k'), '-out', f('c')], { stdio: 'ignore' });
  smtp = await listen(net.createServer(session));
  secure = await listen(tls.createServer({ key: fs.readFileSync(f('k')), cert: fs.readFileSync(f('c')) }, session).on('tlsClientError', () => {}));
  on.port = smtp.address().port;
  t = await start();
  mail = await import('../src/services/mail.js'); mailer = await import('../src/services/mailer.js'); texts = (await import('../src/services/mailtext.js')).texts;
  forget = (await import('../src/services/settings.js')).forgetSettings;
  await t.addUser('root', { admin: true }); aliId = await t.addUser('ali'); saraId = await t.addUser('sara');
  await sql(`UPDATE users SET email = username || '@org.ly', language = CASE username WHEN 'ali' THEN 'en' ELSE 'ar' END`);
  admin = await t.signIn('root'); ali = await t.signIn('ali');
  p = (await admin.post('/projects', { code: 'ERP', name_ar: 'منظومة', name_en: 'ERP <b>system</b>' })).data.id;
  for (const id of [aliId, saraId]) await admin.post(`/projects/${p}/members`, { user_id: id, role: 'member' });
  const g = (await admin.post(`/projects/${p}/groups`, { name_ar: 'م', name_en: 'G' })).data.id;
  const c = (await admin.post(`/projects/${p}/components`, { group_id: g, name_ar: 'ك', name_en: 'C' })).data.id;
  task = async title => (await admin.post(`/projects/${p}/tasks`, { component_id: c, title_ar: title, title_en: title, assignee_id: aliId })).data.id;
});
beforeEach(async () => {
  for (const k of Object.keys(answer)) delete answer[k];
  await sql(`DELETE FROM app_settings; DELETE FROM email_log; DELETE FROM notifications; UPDATE users SET email_prefs = '{}', emailed_at = NULL, digest_day = NULL, is_active = true`);
  forget(); mail.tryNow(); box.length = 0;
  assert.equal((await save(on)).status, 200);
  await sql('UPDATE users SET digest_day = NULL');
});
after(async () => { await t.stop(); smtp.close(); secure.close(); fs.rmSync(dir, { recursive: true }); });

test('settings: administrators only, checked, the password is kept secret and needed again for another server', async () => {
  for (const [m, u, b] of [['GET', '', undefined], ['PATCH', '', { enabled: false }], ['POST', '/test', { to: 'a@b.ly' }]]) assert.equal((await ali.call(m, '/email' + u, b)).status, 403);
  assert.equal((await admin.get('/email')).data.settings.base_url, 'https://pmp.org.ly');
  for (const f of [{ host: 'a b' }, { host: 'http://x' }, { port: 0 }, { security: 'ssl' }, { base_url: 'javascript:alert(1)' }, { base_url: 'https://u:p@x.ly' }, { digest_hour: 24 }]) assert.equal((await save(f)).data.error, 'invalid_field', JSON.stringify(f));
  assert.equal((await save({ from_address: 'a@b.ly\r\nBcc: x@y.ly' })).data.error, 'invalid_email');
  assert.equal((await save({ host: '' })).data.error, 'field_required');                   // it is on
  assert.equal((await save({ host: 'mail.org.ly' }, false)).data.error, 'field_required');  // where mail goes: with the password of the administrator
  assert.equal((await admin.patch('/email', { host: 'mail.org.ly', current_password: 'wrong-1234' })).data.error, 'wrong_password');
  await sql('UPDATE users SET failed_attempts = 0');
  assert.equal((await save({ digest_hour: 9 }, false)).status, 200);
  assert.equal((await save({ username: 'pmp', smtp_password: 'S3cret-smtp' })).data.error, 'mail_needs_encryption');
  assert.equal((await save({ security: 'tls', username: 'pmp', smtp_password: 'S3cret-smtp' })).status, 200);
  assert.equal((await save({ host: 'evil.example' })).data.error, 'field_required');
  const d = (await admin.get('/email')).data;
  assert.ok(d.settings.has_password && !('password' in d.settings));
  const kept = (await sql(`SELECT value::text AS v FROM app_settings WHERE key = 'email'`)).rows[0].v, log = (await sql(`SELECT string_agg(coalesce(old_value::text, '') || coalesce(new_value::text, ''), '') AS v FROM audit_log`)).rows[0].v;
  assert.ok(!kept.includes('S3cret') && !log.includes('S3cret') && !log.includes('v1:') && log.includes('•••'));
  assert.equal((await save({ username: '', security: 'none' })).status, 200);
  assert.equal((await admin.get('/email')).data.settings.has_password, false);
});

test('test email, and what goes wrong in words of our own', async () => {
  const send = async () => (await admin.post('/email/test', { to: 'x@org.ly' })).data;
  assert.deepEqual(await send(), { ok: true });
  assert.deepEqual(box[0].to, ['x@org.ly']);
  assert.match(box[0].raw, /Auto-Submitted: auto-generated/i);
  assert.ok(!/^Reply-To/im.test(box[0].raw));
  assert.equal((await save({ reply_to: 'nope' }, false)).data.error, 'invalid_email');
  assert.equal((await save({ reply_to: 'help@org.ly' }, false)).status, 200);
  await send();
  assert.match(box.pop().raw, /^Reply-To: help@org\.ly/im);
  answer.RCPT = '550 no such user secret-banner';
  assert.deepEqual(await send(), { error: 'mail_recipient', reply: 550, said: '550 no such user secret-banner' });
  assert.equal((await admin.get('/email')).data.log[0].reply, '550 no such user secret-banner');
  assert.ok(!JSON.stringify((await admin.get('/system')).data).includes('secret-banner'));
  assert.equal((await mailer.mailState()).failing, false);
  delete answer.RCPT; answer.MAIL = '550 not you';
  assert.equal((await send()).error, 'mail_refused');
  assert.equal((await admin.get('/system')).data.items.email.code, 'email_failing');
  await save({ port: 1 });
  assert.equal((await send()).error, 'mail_connect');
  await save({ host: 'localhost', port: secure.address().port, security: 'tls' });
  assert.equal((await send()).error, 'mail_certificate');                                  // a certificate nobody vouches for is refused
  await save({ host: '127.0.0.1', port: on.port, security: 'starttls' });
  assert.notEqual((await send()).error, undefined);                                         // no quiet fall back to clear text
  assert.equal(box.length, 1);
});

test('news: after a moment, together, in the language of the person, only unread and once', async () => {
  const a = await task('Payroll <script>'), b = await task('Leave');
  await mail.sendNews();
  assert.equal(box.length, 0);                                                              // it may be read on the page first
  await mail.sendNews(later(3));
  assert.equal(box.length, 1);
  assert.deepEqual(box[0].to, ['ali@org.ly']);
  const body = text(box[0]);
  assert.match(body, /root name assigned ERP-1 to you[\s\S]*https:\/\/pmp\.org\.ly\/projects\/\d+\/task\/\d+/);
  assert.match(box[0].raw, /Subject: 2 new notifications/);
  assert.ok(!/<script>/.test(Buffer.from(box[0].raw.replace(/=\r\n/g, '').replace(/=3C/g, '<').replace(/=3E/g, '>')).toString().split('text/html')[1]));
  await mail.sendNews(later(20));
  assert.equal(box.length, 1);
  await sql('DELETE FROM notifications');
  await admin.post(`/projects/${p}/tasks/${a}/notes`, { text: 'very private words @ali' });
  await admin.post(`/projects/${p}/tasks/${b}/notes`, { text: 'more' });
  await sql(`UPDATE users SET digest_day = $1`, [(await import('../src/services/calendar.js')).today()]);
  await mail.sendNews(later(5));
  assert.equal(box.length, 1);                                                              // not two emails within ten minutes
  await mail.sendNews(later(11));
  assert.equal(box.length, 2);
  assert.match(box[1].raw, /Subject: root name mentioned you in ERP-/);
  assert.ok(!text(box[1]).includes('private words'));
  await ali.post('/me/notifications/read', { up_to: 2147483647 });
  await sql('UPDATE users SET digest_day = NULL');
  await mail.sendNews(later(30));
  assert.equal(box.length, 2);                                                              // read meanwhile
});

test('the daily summary, one\'s own choice, and more news on the same task', async () => {
  const a = await task('Payroll');
  await sql('DELETE FROM notifications');
  await admin.post(`/projects/${p}/tasks/${a}/notes`, { text: 'one' });
  await mail.sendNews();
  assert.match(box[0].raw, /Subject: Daily summary: 1/);
  await admin.post(`/projects/${p}/tasks/${a}/notes`, { text: 'two' });
  await mail.sendNews(later(60));
  assert.equal(box.length, 1);                                                              // once a day
  await sql('UPDATE users SET digest_day = NULL');
  await mail.sendNews(later(60));
  assert.match(text(box[1]), /2 new notes on ERP-/);
  assert.equal((await ali.patch('/me/email', { follow: 'weekly' })).data.error, 'invalid_field');
  assert.equal((await ali.patch('/me/email', { follow: 'off' })).status, 200);
  assert.deepEqual((await ali.get('/me/email')).data, { enabled: true, digest_hour: 0, address: 'ali@org.ly', prefs: { assigned: 'now', mention: 'now', dates: 'daily', follow: 'off' } });
  await admin.post(`/projects/${p}/tasks/${a}/notes`, { text: 'three' });
  await sql('UPDATE users SET digest_day = NULL');
  await mail.sendNews(later(120));
  await ali.patch('/me/email', { follow: 'now' });
  await mail.sendNews(later(180));
  assert.equal(box.length, 2);                                                              // what came while it was off stays unsent
});

test('nobody gets what they may not see, nor news of before', async () => {
  await task('Hidden');
  await sql('UPDATE projects SET status = $2 WHERE id = $1', [p, 'archived']);
  await mail.sendNews(later(3));
  await sql('UPDATE projects SET status = $2 WHERE id = $1', [p, 'active']);
  await sql('UPDATE users SET is_active = false WHERE id = $1', [aliId]);
  await mail.sendNews(later(3));
  await sql('UPDATE users SET is_active = true');
  await save({ enabled: false }, false);
  await mail.sendNews(later(3));
  await save({ enabled: true }, false);                                                     // starts clean
  await mail.sendNews(later(60));
  assert.equal(box.length, 0);
});

test('failures: a wrong address is given up, a server that is down is tried again later', async () => {
  await task('One');
  answer.RCPT = '550 unknown';
  await mail.sendNews(later(3));
  delete answer.RCPT;
  await mail.sendNews(later(40));
  assert.equal(box.length, 0);
  await sql('UPDATE users SET emailed_at = NULL');
  await task('Two');
  answer.MAIL = '451 busy';
  assert.equal((await mail.sendNews(later(3))).error, 'mail_refused');
  delete answer.MAIL;
  assert.equal(await mail.sendNews(later(3.5)), null);
  await mail.sendNews(later(5));
  assert.equal(box.length, 1);
  await sql('UPDATE users SET emailed_at = NULL');
  await task('Three');
  answer.TEXT = '554 looks like spam';
  await mail.sendNews(later(6));
  delete answer.TEXT;
  await mail.sendNews(later(10));
  assert.equal(box.length, 1);
  await mail.sendNews(later(40));
  assert.equal(box.length, 2);
});

test('invitation: one link, one use, two-step verification stays', async () => {
  assert.equal((await admin.post('/users', { username: 'nomail', full_name: 'N', send_link: true })).data.error, 'user_without_email');
  const r = await admin.post('/users', { username: 'huda', full_name: 'هدى', email: 'huda@org.ly', send_link: true });
  assert.deepEqual([r.status, r.data.link_sent, 'temporary_password' in r.data], [201, true, false]);
  const id = r.data.user.id, first = token(box[0]), c = t.client();
  assert.ok(!(await sql('SELECT token_hash FROM password_links')).rows.some(x => x.token_hash === first));
  assert.deepEqual((await c.post('/auth/link', { token: first })).data, { username: 'huda', language: 'ar', password_min: 10 });
  assert.equal((await admin.post(`/users/${id}/send-link`)).status, 200);
  const link = token(box[1]);
  assert.equal((await c.post('/auth/link', { token: first })).data.error, 'link_invalid');   // replaced
  assert.equal((await c.post('/auth/link/password', { token: link, new_password: 'short1' })).data.error, 'weak_password');
  const both = await Promise.all([1, 2].map(i => t.client().post('/auth/link/password', { token: link, new_password: `Nightjar-2026-${i}` })));
  assert.deepEqual(both.map(x => x.status).sort(), [200, 400]);
  const good = `Nightjar-2026-${both.findIndex(x => x.status === 200) + 1}`;
  assert.equal((await c.get('/auth/me')).data.stage, 'signed_out');                          // the link signs nobody in
  assert.equal((await c.post('/auth/login', { username: 'huda', password: good })).data.stage, 'done');
  // the next one is for a new password; a sign-in still needs the second step
  await admin.post(`/users/${id}/send-link`);
  await sql(`UPDATE users SET totp_enabled = true WHERE id = $1`, [id]);
  assert.equal((await t.client().post('/auth/link/password', { token: token(box[2]), new_password: PASSWORD + 'x' })).status, 200);
  assert.equal((await c.get('/projects')).status, 401);
  assert.equal((await c.post('/auth/login', { username: 'huda', password: PASSWORD + 'x' })).data.stage, 'verify');
  // another address, a disabled account or time make a link useless
  for (const undo of [() => admin.patch(`/users/${id}`, { email: 'h2@org.ly' }), () => admin.patch(`/users/${id}`, { is_active: false }), () => sql(`UPDATE password_links SET expires_at = now()`)]) {
    await sql('UPDATE users SET is_active = true WHERE id = $1', [id]);
    assert.equal((await admin.post(`/users/${id}/send-link`)).status, 200);
    await undo();
    assert.equal((await c.post('/auth/link', { token: token(box.at(-1)) })).data.error, 'link_invalid');
  }
  await sql('UPDATE users SET is_active = true WHERE id = $1', [id]);
  answer.MAIL = '550 no';
  const x = await admin.post('/users', { username: 'late', full_name: 'L', email: 'late@org.ly', send_link: true });
  assert.deepEqual([x.status, x.data.link_sent, x.data.link_error], [201, false, 'mail_refused']);
  assert.equal((await admin.post(`/users/${(await admin.get('/auth/me')).data.user.id}/send-link`)).data.error, 'use_profile');
  await save({ enabled: false }, false);
  assert.equal((await admin.post(`/users/${id}/send-link`)).data.error, 'email_off');
  assert.equal((await ali.post(`/users/${id}/send-link`)).status, 403);
});

test('words: both languages, every kind of notification, every reason on the pages', async () => {
  assert.deepEqual(Object.keys(texts.ar).sort(), Object.keys(texts.en).sort());
  for (const k of Object.keys(texts.ar)) assert.deepEqual(texts.ar[k].match(/\{\w+\}/g)?.sort(), texts.en[k].match(/\{\w+\}/g)?.sort(), k);
  assert.deepEqual(Object.values(mail.GROUPS).flat().filter(k => !texts.en[k]), []);
  const page = await import('../../frontend/src/i18n/admin/email.js'), src = fs.readFileSync(new URL('../src/services/mailer.js', import.meta.url), 'utf8');
  const codes = [...new Set([...src.matchAll(/'(mail_[a-z]+)'/g)].map(m => 'err_' + m[1]))];
  assert.ok(codes.length > 8);
  assert.deepEqual(codes.filter(c => !page.ar[c] || !page.en[c]), []);
});
