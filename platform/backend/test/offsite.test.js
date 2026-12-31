import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { PASSWORD, start } from './helper.js';

const SSHD = ['/usr/sbin/sshd', '/usr/local/sbin/sshd', '/opt/homebrew/sbin/sshd'].find(existsSync), skip = SSHD ? false : 'no sshd on this machine (package openssh-server)';
const cp = { current_password: PASSWORD }, me = os.userInfo().username;
let t, admin, root, dir, there, o, b, sys, port, server, forget;
const run = (cmd, ...args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
const names = async d => (await fs.readdir(d)).filter(n => b.NAME.test(n)).sort();
const page = async () => (await admin.get('/backups')).data;
const set = f => admin.patch('/backups/offsite', { ...f, ...cp });
const testing = async () => (await admin.post('/backups/offsite/test')).data;
const fake = async (n, size = 100) => { const name = `pmp-2025${String(n).padStart(4, '0')}-000000-auto.pmpbak`; await fs.writeFile(path.join(there, name), Buffer.alloc(size)); return name; };

async function sshd(...more) {
  await stopSshd();
  if (process.getuid() === 0) mkdirSync('/run/sshd', { recursive: true });
  const conf = path.join(root, 'sshd.conf');
  // the first value of a word counts, so the ones of a test go first
  await fs.writeFile(conf, [...more, `Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${root}/host`, 'PidFile none', `AuthorizedKeysFile ${root}/authorized`, 'StrictModes no', 'UsePAM no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no',
    'PermitRootLogin prohibit-password', 'Subsystem sftp internal-sftp', 'MaxStartups 100'].join('\n') + '\n');
  let said = '';
  server = spawn(SSHD, ['-D', '-e', '-f', conf], { stdio: ['ignore', 'ignore', 'pipe'] });
  server.stderr.on('data', d => { said += d; });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error('sshd ended: ' + said);
    if (await new Promise(ok => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); ok(true); }).on('error', () => ok(false)); })) return;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('sshd does not answer: ' + said);
}
const stopSshd = async () => { if (!server || server.exitCode !== null || server.signalCode) return; const over = new Promise(r => server.once('exit', r)); server.kill(); await over; };
const trust = async () => { const { found } = (await admin.post('/backups/offsite/host-key/scan')).data; const r = await admin.post('/backups/offsite/host-key', { fingerprint: found.fingerprint, ...cp }); assert.equal(r.status, 200, r.data.error); await o.copyNow(); return found; };

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'pmp-offsite-')); dir = path.join(root, 'here'); there = path.join(root, 'there');
  await fs.mkdir(there);
  t = await start({ BACKUP_DIR: dir });
  o = await import('../src/services/offsite.js'); b = await import('../src/services/backup.js'); sys = await import('../src/services/system.js'); forget = (await import('../src/services/settings.js')).forgetSettings;
  await t.addUser('root', { admin: true }); await t.addUser('ali');
  admin = await t.signIn('root');
  const key = (await admin.post('/backups/key', cp)).data.recovery_key;
  await admin.post('/backups/key/confirm', { recovery_key: key });
  port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
});
after(async () => { await stopSshd(); await o.copyNow(); await t.stop(); await fs.rm(root, { recursive: true, force: true }); });

// ---- without a server ----
test('host, account and folder: nothing that could be read as an option or a command', () => {
  const ok = (f, ...vs) => { for (const v of vs) assert.equal(f(v, 'f'), v); }, no = (f, ...vs) => { for (const v of vs) assert.throws(() => f(v, 'f'), { code: 'invalid_field' }, JSON.stringify(v)); };
  ok(o.hostField, '', 'backup.example.com', 'nas', '192.0.2.7', '2001:db8::7', 'xn--mgbh0fb.example');
  no(o.hostField, '-oProxyCommand=x', '-a', 'a b', 'a\nb', 'a@b', 'a/b', 'a;b', '$(x)', 'a..b', 'fe80::1%eth0', '[::1]', 'a-', 'x'.repeat(64), 5, null);
  ok(o.userField, 'pmpcopy', 'u123456-sub1', 'a.b_c');
  no(o.userField, '-l', 'a b', 'a"b', "a'b", 'a%h', 'a\nb', 'a@b', '1a', 'x'.repeat(33));
  ok(o.folderField, '/backups', 'backups', '/srv/copies/pmp-1', './x'.slice(2));
  no(o.folderField, '/', '-r', '/a/-r', '/a/../b', '..', '/a b', '/a"b', "/a'b", '/a\nrm b', '/a*', '/a?', '/a[b]', '/a//b', '/a\\b', '!ls', '#x', '~', '/a/', 'x'.repeat(201));
  assert.equal(o.hostField(' nas \n', 'f'), 'nas');
});

test('what is sent and what is deleted there: only our names, oldest first, never the last one', () => {
  const n = d => `pmp-202601${String(d).padStart(2, '0')}-020000-auto.pmpbak`, m = 'pmp-20260103-120000-manual.pmpbak', r = 'pmp-20260103-130000-before-restore.pmpbak';
  assert.deepEqual(o.beyond([n(2), n(1), n(3), 'notes.txt', '../x', 'pmp-20250101-000000-auto.pmpbak.part', 'pmp-20250101-000000-other.pmpbak'], 2), [n(1)]);
  assert.deepEqual(o.beyond([n(1)], 0), []);
  assert.deepEqual(o.beyond([n(1), n(2), n(3), m, r], 3), [n(2), n(1)]);
  const local = [n(4), n(3), m, n(1)].map(name => ({ name, size: 10 }));
  assert.deepEqual(o.missing(local, new Map(), 30).map(f => f.name), [n(4), m, n(3), n(1)]);
  assert.deepEqual(o.missing(local, new Map([[n(4), 10], [m, 9], [n(2), 10]]), 4).map(f => f.name), [m, n(3)]);          // m is cut there; n(1) would not stay
  assert.equal(o.madeAt(m), '2026-01-03T12:00:00.000Z');
});

test('what the programs say becomes one of our reasons; the list of sizes', () => {
  const is = (said, code) => assert.equal(o.reason(said), code, said);
  is('@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.\nConnection closed', 'offsite_host_changed');
  is('u@h: Permission denied (publickey).\nConnection closed', 'offsite_key_refused');
  is('ssh: connect to host h port 22: Connection refused\nConnection closed', 'offsite_unreachable');
  is('ssh: Could not resolve hostname h: Name or service not known\nConnection closed', 'offsite_unreachable');
  is('Connection timed out during banner exchange', 'offsite_timeout'); is('Timeout, server h not responding.', 'offsite_timeout');
  is('subsystem request failed on channel 0\nConnection closed', 'offsite_no_sftp');
  is('stat remote: No such file or directory', 'offsite_folder_missing'); is('Can\'t change directory: "/x" is not a directory', 'offsite_folder_missing');
  is('dest open "/x/a.part": Permission denied', 'offsite_not_writable'); is('write remote "/x/a.part": Failure', 'offsite_no_space');
  is('client_loop: send disconnect: Broken pipe\nConnection closed', 'offsite_closed'); is('something else', 'offsite_failed');
  assert.deepEqual([...o.readList('sftp> ls -ln\n-rw-r--r--    ? root     root         3000 Dec 31 20:34 x\ndrwx------    ? 0  0  4096 Jan  1  2026 folder\n-rw-------    1 1000     1000     5368709120 Jan  1  2026 a b\n')], [['x', 3000], ['a b', 5368709120]]);
});

test('administrators only; the place needs the password; not on before it is complete', async () => {
  const ali = await t.signIn('ali');
  for (const [m, u] of [['PATCH', ''], ['POST', '/key'], ['POST', '/host-key/scan'], ['POST', '/host-key'], ['POST', '/test']]) assert.equal((await ali.call(m, '/backups/offsite' + u, cp)).status, 403, m + u);
  const p = async f => (await admin.patch('/backups/offsite', f)).data;
  assert.deepEqual(await p({ offsite_enabled: true }), { error: 'field_required', field: 'offsite_host' });
  assert.equal((await testing()).error, 'offsite_not_set');
  assert.equal((await admin.post('/backups/offsite/host-key/scan')).data.error, 'offsite_not_set');
  const place = { offsite_host: '127.0.0.1', offsite_port: port, offsite_username: me, offsite_folder: there };
  assert.deepEqual(await p(place), { error: 'field_required', field: 'current_password' });
  assert.equal((await p({ ...place, current_password: PASSWORD + 'x' })).error, 'wrong_password');
  assert.equal((await p({ offsite_host: '-oProxyCommand=id', ...cp })).error, 'invalid_field');
  assert.equal((await p({ offsite_keep: 2 })).error, 'invalid_field');
  assert.equal((await admin.patch('/backups', { offsite_enabled: true })).data.error, 'unknown_field');
  assert.equal((await set(place)).status, 200);
  assert.equal((await testing()).error, 'offsite_no_key');
  assert.equal((await p({ offsite_enabled: true })).error, 'offsite_no_key');
  assert.deepEqual((await sys.offsiteState()), { state: 'info', code: 'offsite_off' });
});

test('our key: only the public one is shown; another one needs the password', async () => {
  const first = (await admin.post('/backups/offsite/key')).data.public_key;
  assert.match(first, /^ssh-ed25519 \S+ pmp-backups$/);
  assert.equal((await admin.post('/backups/offsite/key')).data.error, 'field_required');
  assert.equal((await page()).offsite.public_key, first);
  const second = (await admin.post('/backups/offsite/key', cp)).data.public_key;
  assert.notEqual(second, first);
  assert.equal((await fs.stat(path.join(dir, 'offsite_key'))).mode & 0o777, 0o600);
  assert.equal(run('ssh-keygen', '-y', '-P', '', '-f', path.join(dir, 'offsite_key')).trim().split(' ')[1], second.split(' ')[1]);
  const secret = (await fs.readFile(path.join(dir, 'offsite_key'), 'utf8')).split('\n')[3];
  const everything = JSON.stringify(await page()) + JSON.stringify((await t.pool.query('SELECT * FROM audit_log')).rows) + JSON.stringify((await t.pool.query('SELECT * FROM app_settings')).rows);
  assert.ok(secret.length > 40 && !everything.includes(secret));
  assert.equal((await admin.get('/backups/offsite_key')).status, 404);
  assert.equal((await testing()).error, 'offsite_host_unknown');
  assert.equal((await admin.patch('/backups/offsite', { offsite_enabled: true })).data.error, 'offsite_host_unknown');
});

test('nobody answers, and without OpenSSH', async () => {
  assert.equal((await admin.post('/backups/offsite/host-key/scan')).data.error, 'offsite_unreachable');
  const PATH = process.env.PATH;
  try { process.env.PATH = root; assert.equal((await admin.post('/backups/offsite/host-key/scan')).data.error, 'offsite_no_tools'); } finally { process.env.PATH = PATH; }
});

test('a restore keeps the place of this server; from the file it comes turned off', async () => {
  const at = async () => { const s = await b.backupSettings(); return [s.offsite_enabled, s.offsite_host, s.offsite_port, s.offsite_folder]; }, mine = await at();
  const { rows: [{ value }] } = await t.pool.query(`SELECT value FROM app_settings WHERE key = 'backup'`), put = async v => { await t.pool.query(`UPDATE app_settings SET value = $1 WHERE key = 'backup'`, [JSON.stringify(v)]); forget(); };
  await put({ ...value, offsite_enabled: true, offsite_host: 'old.example', offsite_port: 2022 });
  const name = await b.backupNow('manual'), key = b.openKey(value.keys.at(-1));
  await put(value);
  await b.restore(path.join(dir, name), key);
  assert.deepEqual(await at(), mine);
  await put({ keys: value.keys });                        // a server where no place was chosen
  await b.restore(path.join(dir, name), key);
  assert.deepEqual(await at(), [false, 'old.example', 2022, there]);
  await put(value);
  await fs.rm(path.join(dir, name));
  admin = await t.signIn('root');
});

// ---- with a real one ----
test('accepting the key of the server, testing, copying, and what is kept there', { skip }, async () => {
  run('ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', root + '/host');
  await fs.writeFile(root + '/authorized', '');
  await sshd();
  const { found, before: none } = (await admin.post('/backups/offsite/host-key/scan')).data;
  assert.equal(none, null);
  assert.equal(found.fingerprint, run('ssh-keygen', '-lf', root + '/host.pub').split(' ')[1]);
  const accept = f => admin.post('/backups/offsite/host-key', f);
  assert.equal((await accept({ fingerprint: 'SHA256:other', ...cp })).data.error, 'offsite_scan_expired');
  assert.equal((await accept({ fingerprint: found.fingerprint })).data.error, 'field_required');
  assert.equal((await accept({ fingerprint: found.fingerprint, ...cp })).status, 200);
  assert.equal((await page()).offsite.host_key.fingerprint, found.fingerprint);

  assert.equal((await testing()).error, 'offsite_key_refused');
  await fs.writeFile(root + '/authorized', `restrict ${await o.publicKey()}\n`);
  const r = await testing();
  assert.ok(r.ok && r.free_bytes > 0, JSON.stringify(r));
  assert.deepEqual(await fs.readdir(there), []);

  const manual = await b.backupNow('manual');
  await fs.writeFile(path.join(there, 'notes.txt'), 'mine'); await fs.writeFile(path.join(there, 'pmp-20250101-000000-auto.pmpbak.part'), 'half');
  const old = []; for (const n of [101, 102, 103]) old.push(await fake(n));
  assert.equal((await set({ offsite_keep: 3, offsite_enabled: true })).status, 200);
  await o.copyNow();
  let d = await page();
  assert.deepEqual([d.offsite.error, d.offsite.healthy, d.offsite.running, d.files.map(f => [f.name, f.copied])], [null, true, null, [[manual, true]]]);
  assert.deepEqual((await fs.readdir(there)).sort(), ['notes.txt', old[1], old[2], manual].sort());
  assert.ok((await fs.readFile(path.join(there, manual))).equals(await fs.readFile(path.join(dir, manual))));
  assert.equal((await sys.offsiteState()).state, 'good');

  // cut there, or gone from there: sent again; deleted here: stays there
  await fs.truncate(path.join(there, manual), 10);
  await o.copyNow();
  assert.equal((await fs.stat(path.join(there, manual))).size, (await fs.stat(path.join(dir, manual))).size);
  // from the page it goes by itself
  const { name } = (await admin.post('/backups')).data;
  for (let i = 0; i < 200; i++) { const now = await page(); if (now.files.find(f => f.name === name)?.copied && !now.offsite.running) break; await new Promise(r2 => setTimeout(r2, 50)); }
  assert.deepEqual(await names(there), [old[2], manual, name].sort());
  await admin.del('/backups/' + manual);
  await o.copyNow();
  assert.ok((await names(there)).includes(manual));
  const acts = (await t.pool.query(`SELECT action, entity FROM audit_log WHERE entity LIKE 'offsite%' ORDER BY seq`)).rows.map(x => x.action + ' ' + x.entity);
  assert.deepEqual(acts, ['create offsite_key', 'create offsite_key', 'trust offsite_host']);
});

test('failures are told in our words, noted, and tried again after an hour; the backup itself is not touched', { skip }, async () => {
  const fail = async code => { assert.equal((await testing()).error, code); await o.copyNow(); const d = await page(); assert.equal(d.offsite.error, code); assert.equal(d.offsite.healthy, false); assert.ok(!JSON.stringify(d).includes('No such file')); };
  await set({ offsite_folder: there + '/none' });
  await fail('offsite_folder_missing');
  assert.equal((await sys.offsiteState()).code, 'offsite_failing');
  assert.match(await b.backupNow('manual'), /-manual/);
  await set({ offsite_folder: '/proc/self' });            // nobody can write there, root included
  assert.ok(['offsite_not_writable', 'offsite_failed'].includes((await testing()).error));
  await set({ offsite_folder: there });
  await o.copyNow();
  assert.equal((await page()).offsite.error, null);

  await sshd('ForceCommand /bin/false');
  await fail('offsite_closed');
  await stopSshd();
  await fail('offsite_unreachable');
  await sshd();
  await o.copyDue(Date.now() + 1800_000);
  assert.equal((await page()).offsite.error, 'offsite_unreachable');
  await o.copyDue(Date.now() + 3601_000);
  assert.equal((await page()).offsite.error, null);

  // another key answers: nothing is sent until a person accepts it
  await fs.rm(root + '/host'); run('ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', root + '/host');
  await sshd();
  const n = await names(there), extra = await b.backupNow('manual');
  await fail('offsite_host_changed');
  assert.deepEqual(await names(there), n);
  const { found, before: was } = (await admin.post('/backups/offsite/host-key/scan')).data;
  assert.notEqual(found.fingerprint, was.fingerprint);
  assert.equal((await testing()).error, 'offsite_host_changed');
  await trust();
  assert.ok((await names(there)).includes(extra));
  // another address: its key is not known
  await set({ offsite_host: 'localhost' });
  assert.deepEqual([(await testing()).error, (await page()).offsite.host_key], ['offsite_host_unknown', null]);
  await set({ offsite_host: '127.0.0.1' });
});

test('a server that accepts and then says nothing runs out of time or is given up when the settings change', { skip }, async () => {
  await stopSshd();
  const open = new Set(), silent = net.createServer(c => { open.add(c); c.on('error', () => {}); }).listen(port, '127.0.0.1');
  await new Promise(r => silent.once('listening', r));
  const going = o.copyNow(), t0 = Date.now();
  await new Promise(r => setTimeout(r, 300));
  assert.ok((await page()).offsite.running);
  assert.equal((await admin.patch('/backups/offsite', { offsite_enabled: false })).status, 200);
  await going;
  assert.ok(Date.now() - t0 < 5000);
  const d = (await page()).offsite;
  assert.deepEqual([d.running, d.settings.offsite_enabled, (await sys.offsiteState()).code], [null, false, 'offsite_off']);
  for (const c of open) c.destroy();
  await new Promise(r => silent.close(r));
});

test('words: every reason has a text in both languages', async () => {
  const page_ = await import('../../frontend/src/i18n/admin/offsite.js'), read = f => fs.readFile(new URL('../src/' + f, import.meta.url), 'utf8');
  const codes = [...new Set([...(await read('services/offsite.js') + await read('routes/offsite.js')).matchAll(/'(offsite_(?!key'|known|host'|port'|username'|folder'|enabled|keep|test'|state'|files')[a-z_]+)'/g)].map(m => 'err_' + m[1]))];
  const states = [...(await read('services/system.js')).matchAll(/'(offsite_[a-z_]+)'/g)].map(m => 'sys_c_' + m[1]).filter(k => k !== 'sys_c_offsite_enabled');
  assert.ok(codes.length >= 16 && states.length === 5, codes.join());
  assert.deepEqual([...codes, ...states].filter(c => !page_.ar[c] || !page_.en[c]), []);
});
