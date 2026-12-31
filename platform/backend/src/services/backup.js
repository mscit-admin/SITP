// Encrypted backups: made by the service once a day into its own folder, checked by reading them back, and restored while
// the service starts, before it answers anyone. Settings key `backup`: { daily, hour, keep, keys: [{ id, sealed, at }], offsite_* };
// the last key is the one in use, the ones before it still open the older files. offsite_*: services/offsite.js.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { migrate } from '../db/migrate.js';
import { query, tx } from '../db/pool.js';
import { toWall } from './announcements.js';
import { BackupError, keyId, newKey, readInfo, seal, unseal } from './backupfile.js';
import { today } from './calendar.js';
import { decrypt, encrypt } from './crypto.js';
import { logger } from './logs.js';
import { forgetSettings, getSettings } from './settings.js';

export { BackupError, newKey };
export const KEY = 'backup';
export const DEFAULTS = { daily: true, hour: 2, keep: 14, keys: [], offsite_enabled: false, offsite_host: '', offsite_port: 22, offsite_username: '', offsite_folder: '', offsite_keep: 30 };
export const LIMITS = { hour: { min: 0, max: 23 }, keep: { min: 3, max: 90 }, offsite_keep: { min: 3, max: 365 }, old_hours: 48, off_server_days: 7 };
const KEEP_SAFETY = 3;                                    // backups made by a restore before it starts
export const NAME = /^pmp-\d{8}-\d{6}-(auto|manual|before-restore)\.pmpbak$/;
const version = JSON.parse(await fs.readFile(new URL('../../package.json', import.meta.url), 'utf8')).version;
const migrationsDir = fileURLToPath(new URL('../db/migrations', import.meta.url));
const newest = async () => (await fs.readdir(migrationsDir)).filter(f => f.endsWith('.sql')).sort().at(-1);

export const backupSettings = () => getSettings(KEY, DEFAULTS);
export const sealKey = key => ({ id: keyId(key), sealed: encrypt(key, KEY, 'backup-key'), at: new Date().toISOString() });
export const openKey = k => decrypt(k.sealed, KEY, 'backup-key');

// ---- the folder ----
// Given by systemd (StateDirectory in pmp.service). null: a service file from before backups.
export async function folder() {
  if (!config.backupDir) return null;
  try { await fs.mkdir(config.backupDir, { recursive: true, mode: 0o700 }); await fs.access(config.backupDir, fs.constants.W_OK); return config.backupDir; } catch { return null; }
}
const inFolder = name => path.join(config.backupDir, name);
export function filePath(name) { if (!NAME.test(name)) throw new BackupError('backup_not_found'); return inFolder(name); }

// What has to survive a restart, beside the files: { auto_day, error, error_at, downloaded_at }
export const readState = async () => JSON.parse(await fs.readFile(inFolder('state.json'), 'utf8').catch(() => '{}'));
export const replace = async (name, data) => { await fs.writeFile(inFolder(name + '.new'), JSON.stringify(data), { mode: 0o600 }); await fs.rename(inFolder(name + '.new'), inFolder(name)); };
export const noteState = async change => replace('state.json', { ...await readState(), ...change });
export const lastRestore = async () => JSON.parse(await fs.readFile(inFolder('restore.json'), 'utf8').catch(() => 'null'));

export async function listBackups() {
  const names = (await fs.readdir(config.backupDir)).filter(n => NAME.test(n)), out = [];
  for (const name of names) {
    try { const [info, s] = [await readInfo(inFolder(name)), await fs.stat(inFolder(name))]; out.push({ name, kind: NAME.exec(name)[1], at: info.at, version: info.version, key: info.key, size: s.size }); }
    catch (e) { logger.warn({ err: e.message, name }, 'a file in the backup folder cannot be read'); }
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

// ---- programs of PostgreSQL ----
// They get the connection and nothing else of the environment, and nothing secret on their command line.
function pgEnv() {
  const env = { PATH: process.env.PATH, LC_ALL: 'C.UTF-8', ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^PG(?!OPTIONS|POOL)/.test(k))) };
  if (config.databaseUrl) {
    const u = new URL(config.databaseUrl), set = (k, v) => { if (v) env[k] = decodeURIComponent(v); };
    set('PGHOST', u.hostname); set('PGPORT', u.port); set('PGUSER', u.username); set('PGPASSWORD', u.password); set('PGDATABASE', u.pathname.slice(1)); set('PGSSLMODE', u.searchParams.get('sslmode'));
  }
  return env;
}
function program(name, args) {
  const child = spawn(name, args, { env: pgEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  let said = '';
  child.stderr.on('data', d => { said = (said + d).slice(-2000); });
  child.stdin.on('error', () => {});                      // it stopped reading: its exit code says why
  const over = new Promise((ok, no) => {
    child.on('error', no);
    child.on('close', code => (code === 0 ? ok() : no(new Error(`${name} ended with ${code}: ${said.trim()}`))));
  });
  over.catch(() => {});                                   // awaited later
  return { child, over };
}

// ---- making and checking ----
// Reads the whole file, as a restore would, without a database. → its meta
export async function checkBackup(file, key) {
  const parts = unseal(file, key), meta = (await parts.next()).value, { child, over } = program('pg_restore', ['-f', '/dev/null']);
  child.stdout.resume();
  const fed = pipeline(Readable.from(parts, { objectMode: false }), child.stdin).catch(e => { if (e instanceof BackupError) throw e; });
  await fed;
  await over.catch(e => { logger.warn({ err: e.message }, 'backup check failed'); throw new BackupError('backup_damaged'); });
  return meta;
}

let busy = null;                                          // one thing at a time: { kind, name, since }
export const running = () => busy;
export async function alone(what, fn) {
  if (busy) throw new BackupError('backup_busy');
  busy = { ...what, since: new Date() };
  try { return await fn(); } finally { busy = null; }
}

export const backupName = (kind, now = new Date()) => `pmp-${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}-${kind}.pmpbak`;
export async function makeBackup(kind, key, name = backupName(kind)) {
  const file = filePath(name), part = file + '.part';
  const [{ size }] = (await query('SELECT pg_database_size(current_database()) AS size')).rows, disk = await fs.statfs(config.backupDir);
  if (disk.bavail * disk.bsize < size + 100 * 1024 * 1024) throw new BackupError('backup_no_space');
  await fs.rm(part, { force: true });
  try {
    // sign-ins and one-time links do not come back with a restore
    const { child, over } = program('pg_dump', ['-Fc', '--no-owner', '--no-privileges', '--exclude-table-data=public.sessions', '--exclude-table-data=public.password_links']);
    child.stdin.end();
    // the platform's own secret goes along: without it, two-step verification would not work on another server
    const meta = { app_secret: config.appSecret, migration: await newest() }, info = { at: new Date().toISOString(), version };
    await pipeline(seal(child.stdout, key, meta, info), createWriteStream(part, { flags: 'wx', mode: 0o600, flush: true }));
    await over;
    await checkBackup(part, key);
    await fs.rename(part, file);
  } catch (e) { await fs.rm(part, { force: true }); throw e; }
  return name;
}

export async function removeOld(keep) {
  const all = await listBackups(), extra = [...all.filter(b => b.kind === 'auto').slice(keep), ...all.filter(b => b.kind === 'before-restore').slice(KEEP_SAFETY)];
  for (const b of extra) await fs.rm(inFolder(b.name), { force: true });
  return extra.length;
}

// kind: auto | manual. A failure is noted for the pages; its words stay in the log.
export const backupNow = (kind, name) => alone({ kind, name }, async () => {
  const s = await backupSettings();
  if (!s.keys.length) throw new BackupError('backup_no_key');
  try {
    const made = await makeBackup(kind, openKey(s.keys.at(-1)), name);
    await noteState({ error: null, error_at: null });
    await removeOld(s.keep);
    return made;
  } catch (e) {
    logger.error({ err: e.message }, 'backup failed');
    const code = e instanceof BackupError ? e.code : 'backup_failed';
    await noteState({ error: code, error_at: new Date().toISOString() }).catch(() => {});
    throw new BackupError(code);
  }
});

// Every minute (server.js): the backup of the day once its hour has come, again after an hour when it failed.
let again = 0;
export async function dailyBackup(now = new Date()) {
  if (busy || now.getTime() < again || !await folder()) return null;
  const s = await backupSettings(), day = today();
  if (!s.daily || !s.keys.length || Number(toWall(now).slice(11, 13)) < s.hour || (await readState()).auto_day === day) return null;
  try { const name = await backupNow('auto'); await noteState({ auto_day: day }); again = 0; return name; } catch (e) { again = now.getTime() + 3600_000; throw e; }
}

// ---- restoring ----
// Everything in the database is replaced, in one transaction: when anything fails, nothing has changed. The keys of now
// are kept, so the files in the folder stay readable. actor: a username for the audit trail.
export async function restore(file, key, { actor = null } = {}) {
  const meta = await checkBackup(file, key);
  if (meta.migration > await newest()) throw new BackupError('backup_newer');
  const kept = (await query('SELECT value FROM app_settings WHERE key = $1', [KEY])).rows[0]?.value;

  const parts = unseal(file, key);
  await parts.next();
  const script = program('pg_restore', ['--no-owner', '--no-privileges', '-f', '-']), db = program('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '-']);
  db.child.stdout.resume();
  const fed = pipeline(Readable.from(parts, { objectMode: false }), script.child.stdin).catch(() => {});
  db.child.stdin.write('BEGIN;\nSET LOCAL lock_timeout = \'30s\';\nDROP SCHEMA public CASCADE;\nCREATE SCHEMA public;\n');
  // the script has to be complete before COMMIT is written: without it, the end of the input undoes everything
  const copied = pipeline(script.child.stdout, db.child.stdin, { end: false }).catch(() => {});
  await Promise.race([Promise.all([fed, copied, script.over]), db.over.then(() => { throw new Error('psql ended early'); })])
    .catch(e => { script.child.kill(); db.child.kill(); throw e; });
  db.child.stdin.end('\nCOMMIT;\n');
  await db.over;

  forgetSettings();
  await migrate({ log: m => logger.info(m) });
  await tx(async c => {
    const old = meta.app_secret, other = old !== config.appSecret;
    const row = async k => (await c.query('SELECT value FROM app_settings WHERE key = $1', [k])).rows[0]?.value;
    const put = (k, v) => c.query('INSERT INTO app_settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [k, JSON.stringify(v)]);
    const theirs = ((await row(KEY))?.keys ?? []).map(k => (other ? { ...k, sealed: encrypt(decrypt(k.sealed, KEY, 'backup-key', old), KEY, 'backup-key') } : k)), mine = kept?.keys ?? [];
    const keys = [...theirs.filter(k => !mine.some(m => m.id === k.id)), ...mine];
    if (!keys.some(k => k.id === keyId(key))) keys.unshift(sealKey(key));
    // where copies go is decided on each server: the other place in the file is taken only when there is none here, and turned off
    const place = Object.keys(kept ?? {}).some(k => k.startsWith('offsite_')), theirRest = Object.entries(await row(KEY) ?? {}).filter(([k]) => !place || !k.startsWith('offsite_'));
    await put(KEY, { ...Object.fromEntries(theirRest), ...kept, keys, offsite_enabled: kept?.offsite_enabled ?? false });
    if (other) {                                          // from another server: what it had encrypted gets the key of this one
      for (const u of (await c.query('SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL')).rows) await c.query('UPDATE users SET totp_secret = $2 WHERE id = $1', [u.id, encrypt(decrypt(u.totp_secret, u.id, 'totp', old), u.id)]);
      await c.query('DELETE FROM user_recovery_codes');    // only their hashes are known; new ones are made on the profile page
      const mail = await row('email');                    // off, or a copy on a second server would write to everyone
      if (mail) await put('email', { ...mail, enabled: false, ...(mail.password ? { password: encrypt(decrypt(mail.password, 'email', 'smtp', old), 'email', 'smtp') } : {}) });
    }
    await c.query('UPDATE notifications SET emailed_at = now() WHERE emailed_at IS NULL');
    await c.query(`INSERT INTO audit_log(user_id, username, action, entity, label, new_value) VALUES ((SELECT id FROM users WHERE username = $1), $2, 'restore', 'backup', $3, $4)`,
      [actor, actor ?? 'command line', path.basename(file), JSON.stringify({ backup_at: (await readInfo(file)).at })]);
  });
  forgetSettings();
}

// From the page: noted here, done by the next start of the service (restorePending).
export const askRestore = (name, actor) => replace('pending.json', { name, actor });
export async function restorePending() {
  if (!await folder()) return;
  for (const f of await fs.readdir(config.backupDir)) if (f.endsWith('.part')) await fs.rm(inFolder(f), { force: true });
  const p = JSON.parse(await fs.readFile(inFolder('pending.json'), 'utf8').catch(() => 'null'));
  if (!p) return;
  await fs.rm(inFolder('pending.json'));                  // tried once, whatever happens
  const done = { name: p.name, at: new Date().toISOString(), ok: false, safety: null, error: null };
  try {
    const s = await backupSettings(), file = filePath(p.name), { key } = await readInfo(file), k = s.keys.find(x => x.id === key);
    if (!k) throw new BackupError('backup_wrong_key');
    logger.info({ name: p.name }, 'restoring a backup');
    done.safety = await makeBackup('before-restore', openKey(s.keys.at(-1)));
    await restore(file, openKey(k), { actor: p.actor });
    done.ok = true;
    logger.info({ name: p.name }, 'backup restored');
  } catch (e) {
    logger.error({ err: e.message, name: p.name }, 'restore failed');
    done.error = e instanceof BackupError ? e.code : 'restore_failed';
  }
  forgetSettings();
  await replace('restore.json', done);
}
