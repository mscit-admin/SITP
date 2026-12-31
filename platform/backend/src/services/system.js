// System status page. Every part is read on its own: one that fails or hangs is "unknown", the others still answer.
// state: good | attention | unknown | info (a figure without a limit). `code` names the reason; the screen has its text.
// The answer never holds an error text, a connection string, a value of the environment or the path of a settings file.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from '../db/pool.js';
import { LIMITS as BACKUP, backupSettings, folder, listBackups, readState } from './backup.js';
import { logger } from './logs.js';
import { offsiteStatus } from './offsite.js';
import { mailSettings, mailState } from './mailer.js';
import { hourly } from './notifications.js';
import { LIVE_TASKS } from './structure.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const migrationsDir = fileURLToPath(new URL('../db/migrations', import.meta.url));
const diskVersion = async () => JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
const runningVersion = await diskVersion();              // of the code in memory; the file changes with an update
const startedAt = new Date(Date.now() - process.uptime() * 1000);

export const LIMITS = { free_disk_pct: 10, free_memory_pct: 10, hourly_minutes: 120, backup_hours: BACKUP.old_hours, node: '22.12 / 24', postgres: 16 };
const HOUR = 3600_000;
const flag = (ok, code) => (ok ? { state: 'good' } : { state: 'attention', code });
const pct = (part, whole) => Math.round((part / whole) * 1000) / 10;

export const diskState = ({ blocks, bavail, bsize }) => (blocks > 0
  ? { ...flag(bavail / blocks >= LIMITS.free_disk_pct / 100, 'disk_low'), free_bytes: bavail * bsize, total_bytes: blocks * bsize, free_pct: pct(bavail, blocks) }
  : { state: 'unknown' });

export function hourlyState(h = hourly, now = Date.now(), started = startedAt) {
  const seen = { last_run_at: h.last_run_at, last_ok_at: h.last_ok_at, outcome: h.outcome, snapshots: h.result?.snapshots ?? null, alerts: h.result?.alerts ?? null };
  const old = now - (h.last_ok_at ?? started) > LIMITS.hourly_minutes * 60_000;
  if (h.outcome === 'failed') return { state: 'attention', code: 'hourly_failed', ...seen };
  if (old) return { state: 'attention', code: 'hourly_old', ...seen };
  return h.last_ok_at ? { state: 'good', ...seen } : { state: 'unknown', code: h.outcome ? 'hourly_skipped' : 'hourly_not_yet', ...seen };
}

export async function backupState(now = Date.now()) {
  if (!await folder()) return { state: 'attention', code: 'backup_not_ready' };
  const s = await backupSettings(), { error_at: failed, downloaded_at } = await readState(), last = (await listBackups())[0], seen = { last_at: last?.at ?? null, size_bytes: last?.size ?? null, downloaded_at: downloaded_at ?? null };
  if (!s.keys.length) return { state: 'attention', code: 'backup_no_key', ...seen };
  if (failed) return { state: 'attention', code: 'backup_failed', ...seen };
  if (!last) return { state: 'attention', code: 'backup_none', ...seen };
  return { ...flag(now - new Date(last.at) <= LIMITS.backup_hours * HOUR, 'backup_old'), ...seen };
}

export async function offsiteState() {
  if (!await folder() || !(await backupSettings()).offsite_enabled) return { state: 'info', code: 'offsite_off' };
  const { healthy, last_copy_at, error, error_at, running } = await offsiteStatus(), seen = { last_copy_at, copy_error: error, copy_error_at: error_at };
  if (error) return { state: 'attention', code: 'offsite_failing', ...seen };
  if (!last_copy_at) return { state: 'unknown', code: running ? 'offsite_running' : 'offsite_not_yet', ...seen };
  return { ...flag(healthy, 'offsite_old'), ...seen };
}

const PARTS = {
  async platform() {
    const installed = await diskVersion();
    return { ...flag(installed === runningVersion, 'restart_needed'), version: runningVersion, installed };
  },
  service: () => ({ state: 'info', started_at: startedAt, uptime_seconds: Math.floor(process.uptime()) }),
  node() {
    const [major, minor] = process.versions.node.split('.').map(Number);
    return { ...flag(major >= 24 || (major === 22 && minor >= 12), 'node_version'), version: process.versions.node };
  },
  async postgres() {
    const v = (await query(`SELECT current_setting('server_version') AS version, current_setting('server_version_num')::int AS num`)).rows[0];
    return { ...flag(v.num >= LIMITS.postgres * 10_000, 'postgres_version'), version: v.version.split(' ')[0] };
  },
  async migrations() {
    const applied = (await query('SELECT version, applied_at FROM schema_migrations ORDER BY version')).rows;
    const files = (await fs.readdir(migrationsDir)).filter(f => f.endsWith('.sql')), done = new Set(applied.map(a => a.version));
    const pending = files.filter(f => !done.has(f)), unknown = applied.filter(a => !files.includes(a.version));
    return { ...flag(!pending.length && !unknown.length, pending.length ? 'migrations_pending' : 'migrations_newer'), applied, pending };
  },
  async database() {
    const { size } = (await query('SELECT pg_database_size(current_database()) AS size')).rows[0];
    const tables = (await query(`SELECT c.relname AS name, pg_total_relation_size(c.oid) AS size_bytes FROM pg_class c
      WHERE c.relkind IN ('r', 'p') AND c.relnamespace = current_schema()::regnamespace ORDER BY 2 DESC, 1 LIMIT 5`)).rows;
    return { state: 'info', size_bytes: size, tables };
  },
  async counts() {
    return { state: 'info', ...(await query(`SELECT (SELECT count(*)::int FROM users WHERE is_active) AS active_users,
      (SELECT count(*)::int FROM projects WHERE status <> 'archived') AS projects, (SELECT count(*)::int ${LIVE_TASKS} AND p.status <> 'archived') AS live_tasks`)).rows[0] };
  },
  disk: async () => diskState(await fs.statfs(root)),
  memory() {
    const free = os.freemem(), total = os.totalmem();
    return { ...flag(free / total >= LIMITS.free_memory_pct / 100, 'memory_low'), free_bytes: free, total_bytes: total, free_pct: pct(free, total), service_bytes: process.memoryUsage.rss() };
  },
  hourly: () => hourlyState(),
  async email() {
    const on = (await mailSettings()).enabled, { failing, ...seen } = await mailState();
    return { ...(!on ? { state: 'info', code: 'email_off' } : flag(!failing, 'email_failing')), ...seen };
  },
  backups: () => backupState(),
  offsite: () => offsiteState(),
};

async function read(name, fn, ms) {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(fn), new Promise((_, no) => { timer = setTimeout(() => no(new Error('timed out')), ms); })]);
  } catch (e) {
    logger.warn({ err: e.message, part: name }, 'system status: part failed');
    return { state: 'unknown', code: 'read_failed' };
  } finally { clearTimeout(timer); }
}

export async function systemStatus(parts = PARTS, ms = 5000) {
  const items = Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([k, fn]) => [k, await read(k, fn, ms)])));
  return { checked_at: new Date(), limits: LIMITS, items };
}
