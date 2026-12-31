import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { PASSWORD, start } from './helper.js';

let t, admin, dir, b, format, key, p, forget;
const cp = { current_password: PASSWORD };
const files = async () => (await admin.get('/backups')).data.files;
const settled = async () => { for (let i = 0; i < 200; i++) { const d = (await admin.get('/backups')).data; if (!d.running) return d; await new Promise(r => setTimeout(r, 25)); } throw new Error('still running'); };
const file = n => path.join(dir, n);
const collect = async parts => { const out = []; for await (const x of parts) out.push(x); return out; };

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pmp-backups-'));
  t = await start({ BACKUP_DIR: path.join(dir) });
  b = await import('../src/services/backup.js'); format = await import('../src/services/backupfile.js'); forget = (await import('../src/services/settings.js')).forgetSettings;
  await t.addUser('root', { admin: true }); await t.addUser('ali');
  admin = await t.signIn('root');
  p = (await admin.post('/projects', { code: 'ERP', name_ar: 'منظومة', name_en: 'System' })).data.id;
});
after(async () => { await t.stop(); await fs.rm(dir, { recursive: true, force: true }); });

test('the file: content comes back; cut, changed, reordered or with another key it is refused', async () => {
  const k = format.newKey(), f = file('x.bin'), MB = 1024 * 1024, data = Buffer.alloc(2 * MB + 7, 'abcdefg');
  assert.match(k, /^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
  assert.equal(format.readKey(` ${k.toLowerCase().replaceAll('-', ' ')}\n`), k);
  assert.equal(format.readKey(k.replaceAll('O', '0').replaceAll('I', '1').replaceAll('B', '8')), k);
  assert.equal(format.readKey(k.slice(1)), null);
  const write = async d => { const out = await collect(format.seal(d, k, { secret: 'in here' }, { at: 'now' })); await fs.writeFile(f, Buffer.concat(out)); return out; };
  for (const size of [0, 1, MB, MB + 1]) { await write([data.subarray(0, size)]); assert.ok(Buffer.concat((await collect(format.unseal(f, k))).slice(1)).equals(data.subarray(0, size)), String(size)); }
  const out = await write([data.subarray(0, 100), data.subarray(100)]), good = Buffer.concat(out);
  assert.equal(out.length, 5);
  assert.deepEqual((await collect(format.unseal(f, k)))[0], { secret: 'in here' });
  assert.ok(!good.includes('in here') && !good.includes('abcdefgabcdefg'));
  const refused = async (bytes, code, with_ = k) => { await fs.writeFile(f, bytes); await assert.rejects(collect(format.unseal(f, with_)), { code }); };
  await refused(good, 'backup_wrong_key', format.newKey());
  await refused(Buffer.concat(out.slice(0, 4)), 'backup_damaged');                          // whole pieces missing at the end
  await refused(good.subarray(0, good.length - 1), 'backup_damaged');
  await refused(Buffer.concat([good, Buffer.from('x')]), 'backup_damaged');
  await refused(Buffer.concat([out[0], out[1], out[3], out[2], out[4]]), 'backup_damaged');
  await refused(Buffer.concat([Buffer.from(out[0].toString('latin1').replace('"at":"now"', '"at":"new"'), 'latin1'), ...out.slice(1)]), 'backup_damaged');
  await refused(Buffer.from('PGDMP something'), 'backup_not_one');
  await fs.rm(f);
});

test('administrators only; no backup without a key; the key is typed back before it counts, and shown again only with the password', async () => {
  const ali = await t.signIn('ali');
  for (const [m, u, body] of [['GET', ''], ['PATCH', '', { keep: 5 }], ['POST', '', {}], ['POST', '/key', cp], ['POST', '/key/show', cp], ['GET', '/pmp-20260101-000000-auto.pmpbak'], ['DELETE', '/x'], ['POST', '/x/restore', cp]]) assert.equal((await ali.call(m, '/backups' + u, body)).status, 403, m + u);
  assert.deepEqual((await admin.get('/system')).data.items.backups.code, 'backup_no_key');
  assert.equal((await admin.post('/backups')).data.error, 'backup_no_key');
  assert.equal(await b.dailyBackup(), null);
  assert.equal((await admin.post('/backups/key')).data.error, 'field_required');
  assert.equal((await admin.post('/backups/key', { current_password: 'nope-12345' })).data.error, 'wrong_password');
  key = (await admin.post('/backups/key', cp)).data.recovery_key;
  assert.equal((await admin.get('/backups')).data.key, null);
  assert.equal((await admin.post('/backups/key/confirm', { recovery_key: format.newKey() })).data.error, 'backup_key_mismatch');
  assert.equal((await admin.post('/backups/key/confirm', { recovery_key: key.toLowerCase() })).status, 200);
  assert.equal((await admin.post('/backups/key/confirm', { recovery_key: key })).data.error, 'backup_key_expired');
  assert.equal((await admin.post('/backups/key/show')).data.error, 'field_required');
  assert.equal((await admin.post('/backups/key/show', cp)).data.keys[0].recovery_key, key);
  const kept = (await t.pool.query(`SELECT string_agg(value::text, '') AS v FROM app_settings`)).rows[0].v, log = (await t.pool.query(`SELECT string_agg(coalesce(new_value::text, '') || label, '') AS v FROM audit_log`)).rows[0].v;
  for (const s of [key, key.replaceAll('-', '')]) assert.ok(!kept.includes(s) && !log.includes(s));
  assert.ok(!log.includes('v1:') && log.includes(format.keyId(key)));
  assert.equal((await admin.patch('/backups', { keep: 2 })).data.error, 'invalid_field');
  assert.equal((await admin.patch('/backups', { keys: [] })).data.error, 'unknown_field');
});

test('making one: private, encrypted, downloaded, deleted; once a day; old ones go', async () => {
  const r = await admin.post('/backups');
  assert.equal(r.status, 202);
  const d = await settled();
  assert.deepEqual(d.files.map(f => [f.name, f.kind, f.readable]), [[r.data.name, 'manual', true]]);
  assert.equal((await fs.stat(file(r.data.name))).mode & 0o777, 0o600);
  const raw = await fs.readFile(file(r.data.name));
  assert.ok(!raw.includes('PGDMP') && !raw.includes(process.env.APP_SECRET) && !raw.includes('منظومة'));
  const got = await fetch(`${t.base}/backups/${r.data.name}`, { headers: { cookie: admin.cookie() } });
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(raw));
  assert.ok((await settled()).state.downloaded_at);
  for (const bad of ['..%2Fstate.json', 'state.json', 'pmp-1.pmpbak', r.data.name + '.part']) assert.equal((await admin.get('/backups/' + bad)).status, 404, bad);
  await admin.patch('/backups', { hour: 0 });
  const name = await b.dailyBackup();
  assert.match(name, /-auto\.pmpbak$/);
  assert.equal(await b.dailyBackup(), null);
  for (const n of ['01', '02', '03', '04']) await fs.copyFile(file(name), file(`pmp-202601${n}-000000-auto.pmpbak`));
  await fs.writeFile(file('pmp-20260105-000000-auto.pmpbak'), 'not a backup');
  assert.equal(await b.removeOld(3), 2);
  assert.equal((await files()).filter(f => f.kind === 'auto').length, 3);
  for (const f of (await files()).filter(f => f.name !== r.data.name && f.kind === 'auto')) assert.equal((await admin.del('/backups/' + f.name)).status, 200);
  assert.equal((await admin.get('/system')).data.items.backups.state, 'good');
  const acts = (await t.pool.query(`SELECT DISTINCT action FROM audit_log WHERE entity = 'backup' ORDER BY 1`)).rows.map(x => x.action);
  assert.deepEqual(acts, ['create', 'delete', 'download']);
});

test('a failure leaves no half file and is told', async () => {
  const PATH = process.env.PATH, bin = await fs.mkdtemp(path.join(os.tmpdir(), 'pmp-bin-'));
  await fs.writeFile(path.join(bin, 'pg_dump'), '#!/bin/sh\necho partial\necho "secret words" >&2\nexit 1\n', { mode: 0o755 });
  const n = (await files()).length;
  try { process.env.PATH = bin + ':' + PATH; await assert.rejects(b.backupNow('manual'), { code: 'backup_failed' }); } finally { process.env.PATH = PATH; await fs.rm(bin, { recursive: true }); }
  const d = await settled();
  assert.deepEqual([d.files.length, d.state.error, (await fs.readdir(dir)).some(f => f.endsWith('.part')), JSON.stringify(d).includes('secret words')], [n, 'backup_failed', false, false]);
  assert.equal((await admin.get('/system')).data.items.backups.code, 'backup_failed');
  await assert.rejects(b.alone({}, () => b.backupNow('manual')), { code: 'backup_busy' });
});

test('restore: from the page to the next start; everything is as it was, and what is there now is saved first', async () => {
  const { name } = (await admin.post('/backups')).data;
  await settled();
  await admin.post('/projects', { code: 'NEW', name_ar: 'جديد', name_en: 'New' });
  delete process.env.INVOCATION_ID;                                                          // the tests may run inside a service themselves
  assert.equal((await admin.post(`/backups/${name}/restore`, cp)).data.error, 'restore_needs_service');
  process.env.INVOCATION_ID = 'test';
  let restarted = 0;
  process.on('pmp:restart', () => { restarted++; });
  assert.equal((await admin.post(`/backups/${name}/restore`)).data.error, 'field_required');
  assert.equal((await admin.post(`/backups/${name}/restore`, cp)).status, 202);
  await new Promise(r => setTimeout(r, 500));
  assert.equal(restarted, 1);
  await b.restorePending();
  assert.equal((await admin.get('/projects')).status, 401);                                  // everybody signs in again
  admin = await t.signIn('root');
  assert.deepEqual((await admin.get('/projects')).data.projects.map(x => x.code), ['ERP']);
  const d = (await admin.get('/backups')).data;
  assert.deepEqual([d.last_restore.ok, d.last_restore.name, d.last_restore.error], [true, name, null]);
  assert.ok(d.files.some(f => f.name === d.last_restore.safety && f.kind === 'before-restore' && f.readable));
  assert.equal((await admin.get('/audit/verify')).data.ok, true);
  const last = (await t.pool.query('SELECT username, action, entity, label FROM audit_log ORDER BY seq DESC LIMIT 1')).rows[0];
  assert.deepEqual(last, { username: 'root', action: 'restore', entity: 'backup', label: name });
  assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('chain', 'append_only')`)).rows[0].n, 5);
  await b.restorePending();                                                                  // once only
  // and back again to what was there before
  await b.restore(file(d.last_restore.safety), key);
  admin = await t.signIn('root');
  assert.deepEqual((await admin.get('/projects')).data.projects.map(x => x.code).sort(), ['ERP', 'NEW']);
});

test('a restore that fails changes nothing', async () => {
  const good = (await files()).find(f => f.kind === 'manual').name, PATH = process.env.PATH, real = spawnSync('which', ['pg_restore'], { encoding: 'utf8' }).stdout.trim(), bin = await fs.mkdtemp(path.join(os.tmpdir(), 'pmp-bin-'));
  // the check passes, then the program dies in the middle of its script
  await fs.writeFile(path.join(bin, 'pg_restore'), `#!/bin/sh\nif [ "$2" = /dev/null ]; then exec ${real} "$@"; fi\necho "CREATE TABLE public.half (id int);"\nexit 1\n`, { mode: 0o755 });
  try { process.env.PATH = bin + ':' + PATH; await b.askRestore(good, 'root'); await b.restorePending(); } finally { process.env.PATH = PATH; await fs.rm(bin, { recursive: true }); }
  const d = (await admin.get('/backups')).data;                                             // still signed in
  assert.deepEqual([d.last_restore.ok, d.last_restore.error], [false, 'restore_failed']);
  assert.deepEqual((await admin.get('/projects')).data.projects.map(x => x.code).sort(), ['ERP', 'NEW']);
  assert.equal((await t.pool.query(`SELECT to_regclass('public.half') AS t`)).rows[0].t, null);
  const bytes = await fs.readFile(file(good));
  bytes[bytes.length - 40] ^= 1;
  await fs.writeFile(file('pmp-20260101-000000-manual.pmpbak'), bytes);
  await assert.rejects(b.restore(file('pmp-20260101-000000-manual.pmpbak'), key), { code: 'backup_damaged' });
  await fs.rm(file('pmp-20260101-000000-manual.pmpbak'));
});

test('on another server: two-step verification and the keys work, email is off, an older key still opens its files', async () => {
  const crypto = await import('../src/services/crypto.js'), { config } = await import('../src/config.js'), mine = config.appSecret;
  await t.pool.query(`UPDATE users SET totp_secret = $1 WHERE username = 'ali'`, [crypto.encrypt('ABCDEFGH', (await t.pool.query(`SELECT id FROM users WHERE username = 'ali'`)).rows[0].id)]);
  await t.pool.query(`INSERT INTO app_settings(key, value) VALUES ('email', $1)`, [JSON.stringify({ enabled: true, host: 'h', password: crypto.encrypt('pw', 'email', 'smtp') })]);
  const second = (await admin.post('/backups/key', cp)).data.recovery_key;
  await admin.post('/backups/key/confirm', { recovery_key: second });
  const { name } = (await admin.post('/backups')).data, before = await settled();
  assert.ok(before.files.every(f => f.readable));
  assert.equal((await format.readInfo(file(name))).key, format.keyId(second));
  await assert.rejects(b.restore(file(name), key), { code: 'backup_wrong_key' });
  try {
    config.appSecret = 'another-server-9876543210-abcdefghijklmnopqrstuvwxyz';
    await t.pool.query('DELETE FROM app_settings'); forget();
    await b.restore(file(name), second);
    const ali = (await t.pool.query(`SELECT id, totp_secret FROM users WHERE username = 'ali'`)).rows[0], mail = (await t.pool.query(`SELECT value FROM app_settings WHERE key = 'email'`)).rows[0].value;
    assert.equal(crypto.decrypt(ali.totp_secret, ali.id), 'ABCDEFGH');
    assert.deepEqual([mail.enabled, crypto.decrypt(mail.password, 'email', 'smtp')], [false, 'pw']);
    assert.deepEqual((await b.backupSettings()).keys.map(b.openKey), [key, second]);
  } finally { config.appSecret = mine; }
});

test('words: every reason has a text', async () => {
  const page = await import('../../frontend/src/i18n/admin/backups.js'), read = f => fs.readFile(new URL('../src/' + f, import.meta.url), 'utf8');
  const src = await read('services/backup.js') + await read('services/backupfile.js') + await read('routes/backups.js');
  const codes = [...new Set([...src.matchAll(/(?:BackupError|conflict|bad|notFound)\('(backup_[a-z_]+|restore_[a-z_]+)'/g), ...src.matchAll(/: '(backup_failed|restore_failed)'/g)].map(m => 'err_' + m[1]))];
  assert.ok(codes.length > 10);
  assert.deepEqual(codes.filter(c => !page.ar[c] || !page.en[c]), []);
});
