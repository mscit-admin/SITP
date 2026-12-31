// Copies of the backups on another server, over SFTP with the system's OpenSSH. The files are encrypted already; what this
// protects is where they go (a pinned host key) and the names that are deleted there (only ours, never the last one).
// Settings: the offsite_* keys of `backup`. Beside the backups: our own key, its known_hosts, and what we know in offsite.json:
// { target, copies: { name: size }, last_ok_at, error, error_at, pin: { host, port, type, key, at } }
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { config } from '../config.js';
import { bad } from '../utils/http.js';
import { BackupError, LIMITS, NAME, backupSettings, filePath, folder, listBackups, replace } from './backup.js';
import { serialize } from './lockout.js';
import { logger } from './logs.js';

const SSH_KEY = 'offsite_key', KNOWN = 'offsite_known_hosts', STATE = 'offsite.json', ALIAS = 'pmp-offsite', TRIAL = 'pmp-test.tmp';
const HOUR = 3600_000, SHORT = 60_000, SLOWEST = 100;     // bytes per millisecond: a slower line runs out of time
const inFolder = name => path.join(config.backupDir, name);
const readText = name => fs.readFile(inFolder(name), 'utf8').catch(() => '');
// a run and a test may meet at the same file, so the name of the half-written one is never shared
const writeText = async (name, text) => { const part = inFolder(`${name}.${crypto.randomUUID()}.part`); await fs.writeFile(part, text, { mode: 0o600 }); await fs.rename(part, inFolder(name)); };

// ---- what may be entered ----
// These reach a command line and a list of sftp commands: only plain characters, and nothing that starts like an option.
const matching = ok => (v, field) => { const s = typeof v === 'string' ? v.trim() : null; if (s === null || (s !== '' && !ok(s))) throw bad('invalid_field', { field }); return s; };
const LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?', HOST = new RegExp(`^${LABEL}(\\.${LABEL})*$`, 'i'), PART = '[A-Za-z0-9_][A-Za-z0-9._-]*';
export const hostField = matching(s => s.length <= 253 && (HOST.test(s) || (net.isIPv6(s) && !s.includes('%'))));
export const userField = matching(s => /^[a-z_][a-z0-9_.-]{0,31}$/i.test(s));
export const folderField = matching(s => s.length <= 200 && new RegExp(`^/?${PART}(/${PART})*$`).test(s));

// ---- which files ----
const newestFirst = names => [...names].filter(n => NAME.test(n)).sort().reverse();
export const beyond = (there, keep) => newestFirst(there).slice(Math.max(keep, 1));
// → what to send, newest first. Only what would stay there: an older one would be deleted again at once.
export function missing(local, there, keep) {
  const stay = new Set(newestFirst(new Set([...local.map(f => f.name), ...there.keys()])).slice(0, keep));
  return local.filter(f => stay.has(f.name) && there.get(f.name) !== f.size).sort((a, b) => (a.name < b.name ? 1 : -1));
}
export const madeAt = name => { const [, y, mo, d, h, mi, s] = /^pmp-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-/.exec(name); return `${y}-${mo}-${d}T${h}:${mi}:${s}.000Z`; };

// ---- the programs ----
const REASONS = [
  [/IDENTIFICATION HAS CHANGED|Host key verification failed|no matching host key type/i, 'offsite_host_changed'],
  [/Permission denied \(|Too many authentication failures/i, 'offsite_key_refused'],
  [/during banner exchange|not responding/i, 'offsite_timeout'],
  [/connect to host|Could not resolve/i, 'offsite_unreachable'],
  [/subsystem request failed|Received message too long/i, 'offsite_no_sftp'],
  [/^(stat remote|(remote )?realpath)\b.*No such file|Can't change directory/im, 'offsite_folder_missing'],
  [/^write remote .*Failure|No space left|quota/im, 'offsite_no_space'],      // the protocol has no word of its own for a full disk
  [/Permission denied|Read-only file system/i, 'offsite_not_writable'],
  [/Connection (closed|reset)|Broken pipe/i, 'offsite_closed'],
];
export const reason = said => REASONS.find(([re]) => re.test(said))?.[1] ?? 'offsite_failed';

function tool(name, args, { input = '', ms = SHORT, signal } = {}) {
  return new Promise((ok, no) => {
    const child = spawn(name, args, { cwd: config.backupDir, env: { PATH: process.env.PATH, LC_ALL: 'C.UTF-8' }, stdio: ['pipe', 'pipe', 'pipe'], signal });
    let out = '', said = '', over = null, last;
    const end = code => { over ??= code; child.kill(); last = setTimeout(() => child.kill('SIGKILL'), 5000); };
    const timer = setTimeout(end, ms, 'offsite_timeout');
    child.stdout.setEncoding('utf8').on('data', d => { out += d; if (out.length > 4e6) { out = ''; end('offsite_failed'); } });
    child.stderr.setEncoding('utf8').on('data', d => { said = (said + d).slice(-4000); });
    child.stdin.on('error', () => {});                    // it ended early: its exit code says why
    child.stdin.end(input);
    const done = fn => { clearTimeout(timer); clearTimeout(last); fn(); };
    child.on('error', e => done(() => no(e.code === 'ENOENT' ? new BackupError('offsite_no_tools') : e)));
    child.on('close', code => done(() => (over ? no(new BackupError(over)) : ok({ code, out, said: said.trim() }))));
  });
}

// Nothing of the machine's or the account's own ssh settings is read, and no way in but our key.
const OPTIONS = Object.entries({ User: null, HostKeyAlias: ALIAS, UserKnownHostsFile: KNOWN, GlobalKnownHostsFile: '/dev/null', StrictHostKeyChecking: 'yes', UpdateHostKeys: 'no',
  IdentitiesOnly: 'yes', IdentityAgent: 'none', PreferredAuthentications: 'publickey', PasswordAuthentication: 'no', KbdInteractiveAuthentication: 'no', ForwardAgent: 'no', ClearAllForwardings: 'yes',
  ConnectTimeout: '15', ServerAliveInterval: '15', ServerAliveCountMax: '4', LogLevel: 'ERROR' });
async function sftp(s, lines, more) {
  const args = ['-b', '-', '-F', '/dev/null', '-i', SSH_KEY, '-P', String(s.offsite_port), ...OPTIONS.flatMap(([k, v]) => ['-o', `${k}=${v ?? s.offsite_username}`]),
    '--', net.isIPv6(s.offsite_host) ? `[${s.offsite_host}]` : s.offsite_host];
  const { code, out, said } = await tool('sftp', args, { ...more, input: [`cd ${s.offsite_folder}`, ...lines].join('\n') + '\n' });
  if (code === 0) return out;
  const e = new BackupError(reason(said));
  e.said = said;
  throw e;
}
const inLog = (e, what) => logger.error({ err: e.message, said: e.said }, what);

// ---- our key ----
export const publicKey = async () => (await readText(SSH_KEY + '.pub')).trim() || null;
export const makeKey = () => serialize('offsite-files', async () => {
  const fresh = SSH_KEY + '.new', clean = () => Promise.all([fresh, fresh + '.pub'].map(f => fs.rm(inFolder(f), { force: true })));
  await clean();
  const { code, said } = await tool('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'pmp-backups', '-f', fresh]);
  if (code !== 0) { await clean(); logger.error({ said }, 'making the key for the other server failed'); throw new BackupError('offsite_failed'); }
  await fs.rm(inFolder(SSH_KEY + '.pub'), { force: true });   // never a public key beside another private one
  await fs.rename(inFolder(fresh), inFolder(SSH_KEY));
  await fs.rename(inFolder(fresh + '.pub'), inFolder(SSH_KEY + '.pub'));
  return publicKey();
});

// ---- what we know ----
const readKnown = async () => JSON.parse(await readText(STATE) || '{}');
const target = s => `${s.offsite_username}@${s.offsite_host}:${s.offsite_port}/${s.offsite_folder}`;
const pinFor = (s, known) => (known.pin?.host === s.offsite_host && known.pin.port === s.offsite_port ? known.pin : null);
export const knowsHost = async s => !!pinFor(s, await readKnown());
// Copies and failures belong to one place: with another one they start from nothing.
const seenAt = (s, { pin, ...rest }) => (rest.target === target(s) ? rest : { target: target(s), copies: {} });
const note = (s, change) => serialize('offsite-state', async () => { const known = await readKnown(); await replace(STATE, { pin: known.pin, ...seenAt(s, known), ...change }); });

const fingerprint = key => 'SHA256:' + crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64').replace(/=+$/, '');
const shownPin = p => p && { type: p.type, fingerprint: fingerprint(p.key), at: p.at };

export async function offsiteStatus(now = Date.now()) {
  const s = await backupSettings(), known = await readKnown(), seen = seenAt(s, known), names = newestFirst(Object.keys(seen.copies)), last = names.length ? madeAt(names[0]) : null;
  return {
    settings: Object.fromEntries(Object.entries(s).filter(([k]) => k.startsWith('offsite_'))), public_key: await publicKey(), host_key: shownPin(pinFor(s, known)),
    running: work && { since: work.since, name: work.name }, names, last_copy_at: last, last_ok_at: seen.last_ok_at ?? null, error: seen.error ?? null, error_at: seen.error_at ?? null,
    healthy: s.offsite_enabled && !seen.error && !!last && now - Date.parse(last) <= LIMITS.old_hours * HOUR,
  };
}

// ---- the key of the other server ----
const TYPES = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa'];
export async function scanHost(s) {
  if (!s.offsite_host) throw new BackupError('offsite_not_set');
  const { out, said } = await tool('ssh-keyscan', ['-T', '10', '-t', 'ed25519,ecdsa,rsa', '-p', String(s.offsite_port), '--', s.offsite_host]);
  const found = out.split('\n').map(l => l.trim().split(' ')).filter(l => TYPES.includes(l[1]) && /^[A-Za-z0-9+/]+=*$/.test(l[2] ?? '')).sort((a, b) => TYPES.indexOf(a[1]) - TYPES.indexOf(b[1]))[0];
  if (!found) { logger.warn({ said }, 'no key from the other server'); throw new BackupError('offsite_unreachable'); }
  const pin = { host: s.offsite_host, port: s.offsite_port, type: found[1], key: found[2] };
  return { pin, shown: { type: pin.type, fingerprint: fingerprint(pin.key) }, before: shownPin(pinFor(s, await readKnown())) };
}
export const trustHost = pin => serialize('offsite-state', async () => replace(STATE, { ...await readKnown(), pin: { ...pin, at: new Date().toISOString() } }));

// Everything a session needs, or the reason why there is none.
async function ready(s) {
  if (!await folder()) throw new BackupError('backup_not_ready');
  if (!s.offsite_host || !s.offsite_username || !s.offsite_folder) throw new BackupError('offsite_not_set');
  if (!await publicKey()) throw new BackupError('offsite_no_key');
  const pin = pinFor(s, await readKnown());
  if (!pin) throw new BackupError('offsite_host_unknown');
  const line = `${ALIAS} ${pin.type} ${pin.key}\n`;
  if (await readText(KNOWN) !== line) await writeText(KNOWN, line);
}

// ---- copying ----
// Free bytes for this account, or null: not every server says.
const freeBytes = out => { const m = /^\s*\d+\s+\d+\s+(\d+)\s+\d+\s+\d+%\s*$/m.exec(out); return m ? Number(m[1]) * 1024 : null; };
export const readList = out => new Map([...out.matchAll(/^-\S+ +\S+ +\S+ +\S+ +(\d+) \S+ +\d+ +[\d:]+ (.+)$/gm)].map(m => [m[2], Number(m[1])]));

export const testOffsite = s => serialize('offsite-test', async () => {
  try {
    await ready(s);
    const free = freeBytes(await sftp(s, ['-df .', `put ${SSH_KEY}.pub ${TRIAL}`, `rm ${TRIAL}`]));     // a small file without a secret
    if (free !== null && free < ((await listBackups())[0]?.size ?? 0)) throw new BackupError('offsite_no_space');
    return { free_bytes: free };
  } catch (e) { inLog(e, 'test of the other server failed'); throw e instanceof BackupError ? e : new BackupError('offsite_failed'); }
});

async function round(s, signal) {
  await ready(s);
  const list = await sftp(s, ['-df .', 'ls -ln'], { signal }), all = readList(list), there = new Map([...all].filter(([n]) => NAME.test(n))), keep = s.offsite_keep;
  let free = freeBytes(list);
  const noted = change => note(s, { copies: Object.fromEntries(there), ...change });
  const drop = async names => { if (!names.length) return; await sftp(s, names.map(n => `rm ${n}`), { signal }); for (const n of names) { if (free !== null) free += all.get(n) ?? 0; there.delete(n); } };
  await noted();
  await drop([...[...all.keys()].filter(n => n.endsWith('.part') && NAME.test(n.slice(0, -5))), ...beyond(there.keys(), keep)]);
  for (const { name, size } of missing(await listBackups(), there, keep)) {
    work.name = name;
    if (free !== null && free < size) throw new BackupError('offsite_no_space');
    const part = name + '.part';
    let out;
    try { out = await sftp(s, [`put ${name} ${part}`, ...(there.has(name) ? [`-rm ${name}`] : []), `rename ${part} ${name}`, `ls -ln ${name}`], { signal, ms: 2 * SHORT + size / SLOWEST }); }
    catch (e) { if (!e.said || await fs.access(filePath(name)).then(() => true, () => false)) throw e; continue; }           // deleted here meanwhile
    if (readList(out).get(name) !== size) throw new BackupError('offsite_incomplete');
    there.set(name, size);
    if (free !== null) free -= size;
    await noted();
  }
  await drop(beyond(there.keys(), keep));
  await noted({ last_ok_at: new Date().toISOString(), error: null, error_at: null });
}

// One run at a time; asked for again meanwhile, it runs once more. fresh: the settings changed, what goes on is given up.
// Never fails: what went wrong is noted for the pages, and its words are in the log.
let work = null, next = 0;
export function copyNow({ fresh = false } = {}) {
  if (work) { work.again = true; if (fresh) work.stop.abort(); return work.over; }
  work = { since: new Date(), name: null, again: true, stop: null, over: null };
  work.over = (async () => {
    try {
      while (work.again) {
        const stop = work.stop = new AbortController(), s = await backupSettings();
        Object.assign(work, { again: false, name: null });
        next = Date.now() + HOUR;
        if (!s.offsite_enabled) continue;
        try { await round(s, stop.signal); } catch (e) {
          if (stop.signal.aborted) continue;
          inLog(e, 'copying backups to the other server failed');
          await note(s, { error: e instanceof BackupError ? e.code : 'offsite_failed', error_at: new Date().toISOString() });
        }
      }
    } catch (e) { inLog(e, 'copying backups to the other server failed'); } finally { work = null; }
  })();
  return work.over;
}
// Every minute (server.js): once an hour what is still missing there, also after a failure.
export async function copyDue(now = Date.now()) {
  if (work || now < next || !await folder() || !(await backupSettings()).offsite_enabled) return;
  await copyNow();
}
