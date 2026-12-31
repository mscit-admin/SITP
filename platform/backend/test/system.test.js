import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, admin, user, an, sys, notif;
before(async () => {
  t = await start({ TIME_ZONE: 'Africa/Tripoli' });
  await t.addUser('root', { admin: true });
  await t.addUser('sara');
  admin = await t.signIn('root'); user = await t.signIn('sara');
  an = await import('../src/services/announcements.js');
  sys = await import('../src/services/system.js');
  notif = await import('../src/services/notifications.js');
});
after(() => t.stop());

const wallIn = minutes => an.toWall(new Date(Date.now() + minutes * 60_000));
const current = async (c = user) => (await c.get('/announcements')).data.announcements;
const all = async () => (await admin.get('/announcements/all')).data.announcements;
const stateOf = async id => (await all()).find(a => a.id === id)?.state;
const add = async body => { const r = await admin.post('/announcements', body); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.id; };
const lastAudit = async () => (await t.pool.query(`SELECT action, entity, entity_id, label, old_value, new_value FROM audit_log ORDER BY seq DESC LIMIT 1`)).rows[0];
const auditCount = async () => (await t.pool.query('SELECT count(*) AS n FROM audit_log')).rows[0].n;

test('organisation time: the wall clock converts both ways, also around a change of summer time', () => {
  assert.equal(an.toWall(new Date('2026-12-31T22:30:00Z'), 'Africa/Tripoli'), '2027-01-01T00:30');
  assert.equal(an.fromWall('2027-01-01T00:30', 'Africa/Tripoli').toISOString(), '2026-12-31T22:30:00.000Z');
  for (const [wall, iso] of [['2026-03-29T01:59', '2026-03-29T00:59'], ['2026-03-29T03:00', '2026-03-29T01:00'], ['2026-07-01T12:00', '2026-07-01T10:00'], ['2026-10-25T04:00', '2026-10-25T03:00']]) {
    assert.equal(an.fromWall(wall, 'Europe/Paris').toISOString(), iso + ':00.000Z');
    assert.equal(an.toWall(an.fromWall(wall, 'Europe/Paris'), 'Europe/Paris'), wall);
  }
  assert.equal(an.toWall(an.fromWall('2026-06-01T09:00', 'America/New_York'), 'America/New_York'), '2026-06-01T09:00');
});

test('announcements: users see only the current ones, and nothing about the others', async () => {
  const now = await add({ text_ar: 'الآن' }), later = await add({ text_ar: 'لاحقًا', starts_at: wallIn(60), ends_at: wallIn(120) });
  const warn = await add({ text_ar: 'صيانة', text_en: 'Maintenance', kind: 'warning', starts_at: wallIn(-60), ends_at: wallIn(60) });
  assert.deepEqual((await current()).map(a => a.id), [warn, now]);
  assert.deepEqual(Object.keys((await current())[0]).sort(), ['id', 'kind', 'text_ar', 'text_en', 'version']);
  assert.deepEqual((await current(admin)).map(a => a.id), [warn, now]);
  assert.deepEqual([await stateOf(now), await stateOf(later), await stateOf(warn)], ['showing', 'scheduled', 'showing']);
  // time passes
  await t.pool.query(`UPDATE announcements SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 second' WHERE id = $1`, [warn]);
  await t.pool.query(`UPDATE announcements SET starts_at = now() - interval '1 second' WHERE id = $1`, [later]);
  assert.deepEqual((await current()).map(a => a.id), [now, later]);
  assert.equal(await stateOf(warn), 'ended');
  // ended by hand, before or after its start
  assert.equal((await admin.post(`/announcements/${now}/end`)).status, 200);
  assert.equal(await stateOf(now), 'ended');
  assert.ok((await all()).find(a => a.id === now).ends_at);
  const planned = await add({ text_ar: 'خطة', starts_at: wallIn(60) });
  await admin.post(`/announcements/${planned}/end`);
  assert.deepEqual([await stateOf(planned), (await all()).find(a => a.id === planned).ends_at], ['ended', null]);
  assert.deepEqual((await current()).map(a => a.id), [later]);
  // shown again
  assert.equal((await admin.patch(`/announcements/${now}`, { is_active: true })).data.error, 'announcement_end_past');
  assert.equal((await admin.patch(`/announcements/${now}`, { is_active: true, ends_at: null })).status, 200);
  assert.equal(await stateOf(now), 'showing');
  for (const id of [now, later, warn, planned]) assert.equal((await admin.del(`/announcements/${id}`)).status, 200);
  assert.deepEqual(await all(), []);
});

test('announcements: only administrators write or see the whole list; signing in is needed to read', async () => {
  const id = await add({ text_ar: 'نص' });
  for (const r of [await user.get('/announcements/all'), await user.post('/announcements', { text_ar: 'x' }), await user.patch(`/announcements/${id}`, { text_ar: 'x' }),
    await user.post(`/announcements/${id}/end`), await user.del(`/announcements/${id}`)]) assert.equal(r.status, 403);
  assert.equal((await t.client().get('/announcements')).status, 401);
  assert.equal((await all())[0].text_ar, 'نص');
  await admin.del(`/announcements/${id}`);
});

test('announcements: validation', async () => {
  const err = async b => (await admin.post('/announcements', b)).data;
  assert.deepEqual(await err({ text_en: 'only English' }), { error: 'field_required', field: 'text_ar' });
  assert.deepEqual(await err({ text_ar: '  ' }), { error: 'field_required', field: 'text_ar' });
  assert.equal((await err({ text_ar: 'x'.repeat(501) })).error, 'field_too_long');
  assert.deepEqual(await err({ text_ar: 'x', kind: 'error' }), { error: 'invalid_field', field: 'kind' });
  for (const v of ['2026-13-01T10:00', '2026-02-30T10:00', '2026-01-01T24:00', '2026-01-01 10:00', '2026-01-01T10:00Z', 5]) {
    assert.deepEqual(await err({ text_ar: 'x', starts_at: v }), { error: 'invalid_field', field: 'starts_at' }, String(v));
  }
  assert.equal((await err({ text_ar: 'x', starts_at: wallIn(60), ends_at: wallIn(30) })).error, 'announcement_end_before_start');
  assert.equal((await err({ text_ar: 'x', starts_at: wallIn(-60), ends_at: wallIn(-30) })).error, 'announcement_end_past');
  assert.equal((await err({ text_ar: 'x', is_active: false })).error, 'unknown_field');
  assert.equal((await admin.patch('/announcements/999999', { text_ar: 'x' })).status, 404);
  assert.equal((await admin.post('/announcements/abc/end')).status, 404);
  assert.deepEqual(await all(), []);
});

test('announcements: the version changes with what is read, and only then; every change is audited', async () => {
  const id = await add({ text_ar: 'اجتماع', starts_at: '2026-01-05T10:00' });
  let a = await lastAudit();
  assert.deepEqual([a.action, a.entity, a.entity_id, a.label, a.new_value.starts_at, a.new_value.ends_at],
    ['create', 'announcement', id, 'اجتماع', '2026-01-05 10:00 (Africa/Tripoli)', null]);
  const version = async () => (await current()).find(x => x.id === id).version, v1 = await version(), n = await auditCount();
  // the whole form sent again: no change, no row
  await admin.patch(`/announcements/${id}`, { text_ar: 'اجتماع', text_en: '', kind: 'info', starts_at: '2026-01-05T10:00', ends_at: null, is_active: true });
  assert.deepEqual([await auditCount(), await version()], [n, v1]);
  await admin.patch(`/announcements/${id}`, { ends_at: wallIn(600) });
  assert.equal(await version(), v1);
  await admin.patch(`/announcements/${id}`, { text_en: 'Meeting' });
  a = await lastAudit();
  assert.deepEqual([a.action, a.old_value, a.new_value], ['update', { text_en: '' }, { text_en: 'Meeting' }]);
  const v2 = await version();
  assert.notEqual(v2, v1);
  await admin.patch(`/announcements/${id}`, { kind: 'warning' });
  assert.notEqual(await version(), v2);
  await admin.post(`/announcements/${id}/end`);
  a = await lastAudit();
  assert.deepEqual([a.action, a.old_value.is_active, a.new_value.is_active], ['end', true, false]);
  const m = await auditCount();
  await admin.post(`/announcements/${id}/end`);
  assert.equal(await auditCount(), m);
  await admin.del(`/announcements/${id}`);
  a = await lastAudit();
  assert.deepEqual([a.action, a.old_value.text_en, a.new_value], ['delete', 'Meeting', null]);
  assert.equal((await admin.get('/audit/verify')).data.ok, true);
});

test('system status: administrators only, every part present, no secrets', async () => {
  assert.equal((await user.get('/system')).status, 403);
  assert.equal((await t.client().get('/system')).status, 401);
  const r = await admin.get('/system'), { items } = r.data;
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(items), ['platform', 'service', 'node', 'postgres', 'migrations', 'database', 'counts', 'disk', 'memory', 'hourly', 'email', 'backups']);
  for (const [k, i] of Object.entries(items)) {
    assert.ok(['good', 'attention', 'unknown', 'info'].includes(i.state), k);
    assert.notEqual(i.code, 'read_failed', k);
    if (['attention', 'unknown'].includes(i.state)) assert.ok(i.code, k);
  }
  assert.equal(items.platform.version, JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url))).version);
  assert.deepEqual([items.node.version, items.migrations.state, items.migrations.applied[0].version], [process.versions.node, 'good', '001_init.sql']);
  assert.deepEqual([items.counts.active_users, items.counts.projects, items.counts.live_tasks], [2, 0, 0]);
  assert.ok(items.database.size_bytes > 0 && items.database.tables.length === 5 && items.disk.total_bytes > items.disk.free_bytes);
  const text = JSON.stringify(r.data);
  for (const s of [process.env.APP_SECRET, process.env.DATABASE_URL, process.env.PMP_ENV_FILE, process.env.PATH, 'postgres://', '/etc/', process.cwd(), os.hostname()]) assert.ok(!text.includes(s), s);
});

test('system status: a part that fails or hangs is unknown, without its error text; the rest answers', async () => {
  const r = await sys.systemStatus({ a: () => { throw new Error('postgres://u:secret@h'); }, b: () => new Promise(() => {}), c: async () => ({ state: 'good' }) }, 50);
  assert.deepEqual(r.items, { a: { state: 'unknown', code: 'read_failed' }, b: { state: 'unknown', code: 'read_failed' }, c: { state: 'good' } });
});

test('system status: limits of disk, hourly job and backups', async () => {
  const d = free => sys.diskState({ blocks: 1000, bavail: free, bsize: 4096 }).state;
  assert.deepEqual([d(99), d(100)], ['attention', 'good']);
  // the hourly job
  const now = Date.now(), min = 60_000, at = m => new Date(now - m * min);
  const h = (x, started = at(1)) => { const s = sys.hourlyState({ last_run_at: null, last_ok_at: null, outcome: null, result: null, ...x }, now, started); return [s.state, s.code]; };
  assert.deepEqual(h({}), ['unknown', 'hourly_not_yet']);
  assert.deepEqual(h({}, at(121)), ['attention', 'hourly_old']);
  assert.deepEqual(h({ outcome: 'ok', last_ok_at: at(119) }), ['good', undefined]);
  assert.deepEqual(h({ outcome: 'ok', last_ok_at: at(121) }), ['attention', 'hourly_old']);
  assert.deepEqual(h({ outcome: 'failed', last_ok_at: at(60) }), ['attention', 'hourly_failed']);
  assert.deepEqual(h({ outcome: 'skipped' }), ['unknown', 'hourly_skipped']);
  await assert.rejects(notif.runHourly(async () => { throw new Error('secret text'); }));
  let s = (await admin.get('/system')).data;
  assert.equal(s.items.hourly.code, 'hourly_failed');
  assert.ok(!JSON.stringify(s).includes('secret text'));
  await notif.runHourly();
  s = (await admin.get('/system')).data;
  assert.deepEqual([s.items.hourly.state, s.items.hourly.snapshots, s.items.hourly.alerts], ['good', 0, 0]);
  // backups
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pmp-backup-'));
  try {
    const b = async (n = now) => { const x = await sys.backupState(dir, n); return [x.state, x.code]; };
    assert.deepEqual(await b(), ['attention', 'backup_none']);
    await fs.writeFile(path.join(dir, 'empty.dump'), '');
    await fs.writeFile(path.join(dir, 'notes.txt'), 'x');
    assert.deepEqual(await b(), ['attention', 'backup_none']);
    await fs.writeFile(path.join(dir, 'pmp-1.dump'), 'x');
    assert.deepEqual(await b(), ['good', undefined]);
    assert.deepEqual(await b(now + 49 * 60 * min), ['attention', 'backup_old']);
    assert.equal((await sys.backupState(path.join(dir, 'missing'))).code, 'backup_no_folder');
    const closed = await sys.backupState(path.join(dir, 'notes.txt'));        // not readable as a folder
    assert.deepEqual([closed.state, closed.code, closed.command], ['unknown', 'backup_unreadable', sys.BACKUP_COMMAND]);
  } finally { await fs.rm(dir, { recursive: true }); }
});

test('screen texts: both languages have the same keys, and every code sent has a text', async () => {
  const m = await import('../../frontend/src/i18n/admin/system.js');
  assert.deepEqual(Object.keys(m.ar).sort(), Object.keys(m.en).sort());
  const read = f => fs.readFile(new URL('../src/' + f, import.meta.url), 'utf8');
  const codes = [...(await read('services/system.js')).matchAll(/'((?:disk|memory|hourly|email|backup|restart|node|postgres|migrations|read)_[a-z_]+)'/g)].map(x => 'sys_c_' + x[1]);
  const errors = [...(await read('routes/announcements.js')).matchAll(/bad\('(announcement_\w+)'/g)].map(x => 'err_' + x[1]);
  assert.ok(codes.length > 14 && errors.length === 2);
  assert.deepEqual([...codes, ...errors].filter(k => !m.ar[k]), []);
});
