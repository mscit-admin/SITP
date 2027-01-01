import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import * as i18n from '../../frontend/src/i18n/admin/branding.js';
import { start } from './helper.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
const WEBP = Buffer.concat([Buffer.from('RIFF\x40\0\0\0WEBPVP8 ', 'latin1'), Buffer.alloc(60, 9)]);
const b64 = b => b.toString('base64');
const BUILT_IN = { name_ar: '', name_en: '', message_ar: '', message_en: '', color: '#163a63', logo: null, icon: null };

let t, admin, user, anyone, server;
before(async () => {
  t = await start();
  await t.addUser('root', { admin: true });
  await t.addUser('sara');
  admin = await t.signIn('root');
  user = await t.signIn('sara');
  anyone = t.client();
  server = (await import('../src/app.js')).createApp().listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
});
after(() => { server.closeAllConnections(); server.close(); return t.stop(); });

// the client of the helper reads JSON only, so pictures are read from a second listener of the same application
const raw = (path, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { headers });
const lastAudit = async () => (await t.pool.query('SELECT * FROM audit_log ORDER BY seq DESC LIMIT 1')).rows[0];

test('reading is public and gives the built-in values first', async () => {
  const r = await anyone.get('/branding');
  assert.deepEqual([r.status, r.data], [200, BUILT_IN]);
  assert.equal((await anyone.get('/branding/logo')).status, 404);
  assert.equal((await anyone.get('/branding/other')).status, 404);
});

test('only administrators change it', async () => {
  for (const [c, status] of [[anyone, 401], [user, 403]]) {
    for (const act of [() => c.patch('/branding', { name_en: 'X' }), () => c.put('/branding/logo', { image: b64(PNG) }), () => c.put('/branding/icon', { image: null }), () => c.del('/branding')]) {
      assert.equal((await act()).status, status);
    }
  }
  assert.deepEqual((await anyone.get('/branding')).data, BUILT_IN);
});

test('names and message: cleaned, limited, audited; unknown fields refused', async () => {
  const r = await admin.patch('/branding', { name_ar: ' منصة \u202Eالاختبار ', name_en: 'Test\u0000\n platform', message_en: 'Line 1\nLine 2 \ud800' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.name_ar, r.data.name_en, r.data.message_en], ['منصة الاختبار', 'Test platform', 'Line 1\nLine 2 \ufffd']);
  assert.deepEqual((await anyone.get('/branding')).data, r.data);
  const row = await lastAudit();
  assert.deepEqual([row.action, row.entity, row.label, row.old_value.name_en, row.new_value.name_en], ['update', 'settings', 'branding', '', 'Test platform']);
  assert.equal((await admin.patch('/branding', { name_ar: 'x'.repeat(61) })).data.error, 'field_too_long');
  assert.equal((await admin.patch('/branding', { logo: b64(PNG) })).data.error, 'unknown_field');
  await admin.patch('/branding', { name_en: 'Test platform' });
  assert.equal((await lastAudit()).seq, row.seq, 'no row when nothing changed');
});

test('colour: strict format and at least 4.5:1 with white', async () => {
  for (const color of ['red', '#fff', '#12345g', '#1234567', '#163a63;x', ' #163a63', 5, null]) assert.equal((await admin.patch('/branding', { color })).data.error, 'invalid_field', String(color));
  const low = await admin.patch('/branding', { color: '#777777' });                 // 4.478:1, not to be shown as 4.5
  assert.deepEqual([low.status, low.data.error, low.data.ratio], [400, 'low_contrast', 4.47]);
  assert.equal((await admin.patch('/branding', { color: '#ffffff' })).data.ratio, 1);
  assert.equal((await admin.patch('/branding', { color: '#767676' })).status, 200);   // 4.54:1
  assert.equal((await admin.patch('/branding', { color: '#7A1F5C' })).data.color, '#7a1f5c');
});

test('pictures: recognised by their bytes, limited to 64 kB', async () => {
  const fakes = ['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>', '<!doctype html><script>alert(1)</script>', 'GIF89a' + 'x'.repeat(40), 'x'.repeat(50), '\x89PNG\r\n\x1a\n' + 'x'.repeat(50)];
  for (const f of fakes) assert.equal((await admin.put('/branding/logo', { image: b64(Buffer.from(f, 'latin1')) })).data.error, 'invalid_image');
  for (const image of ['data:image/png;base64,' + b64(PNG), '', 'a', 'ab=c', b64(PNG) + '\n', 7, {}]) assert.equal((await admin.put('/branding/logo', { image })).data.error, 'invalid_image');
  const sized = n => b64(Buffer.concat([PNG, Buffer.alloc(n - PNG.length, 1)]));
  assert.deepEqual((await admin.put('/branding/logo', { image: sized(65537) })).data, { error: 'image_too_large', max: 64 });
  assert.equal((await admin.put('/branding/logo', { image: sized(90000) })).status, 413);
  assert.equal((await admin.put('/branding/other', { image: b64(PNG) })).status, 404);
  assert.equal((await anyone.get('/branding')).data.logo, null);
  assert.equal((await admin.put('/branding/logo', { image: sized(65536) })).status, 200);
});

test('pictures: served as images, cached by fingerprint; the audit row has no bytes', async () => {
  for (const [kind, buf, type] of [['icon', JPEG, 'image/jpeg'], ['icon', WEBP, 'image/webp'], ['logo', PNG, 'image/png']]) {
    const { data } = await admin.put('/branding/' + kind, { image: b64(buf) });
    assert.match(data[kind], new RegExp(`^/api/branding/${kind}\\?v=[0-9a-f]{16}$`));
    const r = await raw(data[kind].slice(4));
    assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options')], [200, type, 'nosniff']);
    assert.match(r.headers.get('cache-control'), /immutable/);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(buf));
    const row = await lastAudit();
    assert.deepEqual(Object.keys(row.new_value), [kind]);
    assert.match(row.new_value[kind], /^(PNG|JPEG|WEBP), \d+ kB, [0-9a-f]{16}$/);
  }
  const old = await raw('/branding/logo?v=0000');
  assert.equal(old.headers.get('cache-control'), 'no-cache');
  assert.equal((await raw('/branding/logo', { 'if-none-match': old.headers.get('etag'), 'cache-control': 'max-age=0' })).status, 304);
  const all = JSON.stringify((await t.pool.query('SELECT old_value, new_value FROM audit_log')).rows);
  assert.ok(!all.includes(b64(PNG).slice(0, 40)) && !all.includes(b64(JPEG).slice(0, 16)));
  assert.equal((await admin.put('/branding/icon', { image: null })).data.icon, null);
  assert.equal((await raw('/branding/icon')).status, 404);
});

test('restore defaults: everything back, audited without bytes', async () => {
  assert.notDeepEqual((await anyone.get('/branding')).data, BUILT_IN);
  assert.deepEqual((await admin.del('/branding')).data, BUILT_IN);
  assert.deepEqual((await anyone.get('/branding')).data, BUILT_IN);
  assert.equal((await raw('/branding/logo')).status, 404);
  const row = await lastAudit();
  assert.deepEqual([row.new_value.logo, row.new_value.color, row.old_value.color], ['', '#163a63', '#7a1f5c']);
  assert.match(row.old_value.logo, /^PNG, /);
  assert.equal((await admin.get('/audit/verify')).data.ok, true);
});

test('the texts of this page exist in both languages', () => {
  assert.deepEqual(Object.keys(i18n.ar).sort(), Object.keys(i18n.en).sort());
  for (const k of ['err_invalid_image', 'err_image_too_large', 'err_low_contrast', 'field_color', 'field_logo', 'field_icon', 'field_message_ar', 'field_message_en']) assert.ok(i18n.en[k], k);
});
