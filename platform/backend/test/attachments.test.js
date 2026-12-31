// Files of a task: sent in parts, checked as a whole, served safely, within their limits.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

const PART = 75_000, MB = 1024 * 1024;
let t, admin, A, B, clean;
const who = {};
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(300)]);

async function project(code) {
  const mgr = await t.addUser(code + '-mgr');
  const p = (await admin.post('/projects', { code, name_ar: 'مشروع ' + code, name_en: 'P ' + code, manager_ids: [mgr] })).data, url = `/projects/${p.id}`;
  const c = who[code + '-mgr'] = await t.signIn(code + '-mgr');
  for (const role of ['member', 'other', 'observer', 'client']) {
    const name = `${code}-${role}`, uid = await t.addUser(name);
    assert.equal((await c.post(url + '/members', { user_id: uid, role: role === 'other' ? 'member' : role })).status, 201);
    who[name] = await t.signIn(name);
  }
  const group = (await c.post(url + '/groups', { name_ar: 'م', name_en: 'G' })).data;
  const comp = (await c.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: group.id })).data;
  const task = async title => (await c.post(url + '/tasks', { title_ar: title, title_en: title, component_id: comp.id })).data;
  return { id: p.id, url, group, comp, newTask: task, task: await task('سر-' + code) };
}

const begin = (c, p, name, size, task = p.task) => c.post(`${p.url}/tasks/${task.id}/attachments`, { name, size });
const part = (c, p, id, n, buf) => c.put(`${p.url}/attachments/${id}/parts/${n}`, { data: buf.toString('base64') });
const finish = (c, p, id, body) => c.call('POST', `${p.url}/attachments/${id}/finish`, body);
async function upload(c, p, name, buf, task) {
  const s = await begin(c, p, name, buf.length, task);
  assert.equal(s.status, 201, JSON.stringify(s.data));
  for (let n = 0; n < s.data.parts; n++) assert.equal((await part(c, p, s.data.id, n, buf.subarray(n * PART, (n + 1) * PART))).status, 200);
  const f = await finish(c, p, s.data.id, { sha256: sha(buf) });
  assert.equal(f.status, 200, JSON.stringify(f.data));
  return f.data;
}
const raw = async (c, path) => {
  const res = await fetch(t.base + path, { headers: { cookie: c.cookie() } });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
};
const list = async (c, p, task = p.task) => (await c.get(`${p.url}/tasks/${task.id}/attachments`)).data;
const count = async (sql, p) => (await t.pool.query(sql, p)).rows[0].n;
const partsLeft = id => count('SELECT count(*)::int AS n FROM attachment_parts WHERE attachment_id = $1', [id]);

before(async () => {
  const send = globalThis.fetch;                       // helper.js keeps the address to itself, and reads every answer as JSON
  globalThis.fetch = (url, o) => { t.base ??= new URL(url).origin + '/api'; return send(url, o); };
  t = await start();
  clean = (await import('../src/services/attachments.js')).cleanUploads;
  await t.addUser('root', { admin: true });
  admin = await t.signIn('root');
  A = await project('fa');
  B = await project('fb');
});
after(() => t.stop());

test('a file of several parts comes back byte for byte, whatever the order and repeats of its parts', async () => {
  const c = who['fa-member'], buf = crypto.randomBytes(PART * 5 + 1234), name = "تقرير 'الربع' (1) 100%.docx";
  const { id, parts } = (await begin(c, A, name, buf.length)).data;
  assert.equal(parts, 6);
  const slice = n => buf.subarray(n * PART, (n + 1) * PART);
  await part(c, A, id, 3, crypto.randomBytes(PART));                                  // replaced below
  const sent = await Promise.all([5, 3, 1, 0, 4, 2, 0, 5].map(n => part(c, A, id, n, slice(n))));
  assert.ok(sent.every(r => r.status === 200));
  assert.equal((await list(who['fa-mgr'], A)).files.length, 0);                        // not there before it is finished
  assert.equal((await raw(c, `${A.url}/attachments/${id}`)).status, 404);
  const [a, b] = await Promise.all([finish(c, A, id, { sha256: sha(buf) }), finish(c, A, id)]);         // the answer was lost and asked for again
  assert.deepEqual([a.status, b.status, a.data.ready_at === b.data.ready_at], [200, 200, true]);
  assert.equal((await part(c, A, id, 0, slice(0))).data.error, 'upload_finished');

  const r = await raw(who['fa-observer'], `${A.url}/attachments/${id}`);
  assert.equal(r.status, 200);
  assert.ok(r.body.equals(buf));
  assert.equal(r.headers.get('content-length'), String(buf.length));
  assert.equal(r.headers.get('content-type'), 'application/octet-stream');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('content-security-policy'), "sandbox; default-src 'none'");
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const d = r.headers.get('content-disposition');
  assert.match(d, /^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''[A-Za-z0-9.%_-]+$/);
  assert.equal(decodeURIComponent(d.split("UTF-8''")[1]), name);

  const audit = (await t.pool.query(`SELECT action, label, new_value, project_id FROM audit_log WHERE entity = 'attachment' AND entity_id = $1`, [id])).rows;
  assert.deepEqual(audit, [{ action: 'upload', label: name, new_value: { size: buf.length, task: 'سر-fa (FA-1)' }, project_id: A.id }]);
  const f = (await list(who['fa-observer'], A)).files[0];
  assert.deepEqual([f.name, f.size, f.by_name, f.image], [name, buf.length, 'fa-member name', false]);
});

test('missing or wrong parts, and a false size or checksum, are refused', async () => {
  const c = who['fa-member'], size = PART * 2 + 10, { id } = (await begin(c, A, 'a.bin', size)).data;
  const put = async (n, b) => { const r = await part(c, A, id, n, b); return r.data.error ?? r.status; };
  assert.equal(await put(0, Buffer.alloc(PART)), 200);
  assert.equal(await put(1, Buffer.alloc(PART - 1)), 'invalid_part');
  assert.equal(await put(2, Buffer.alloc(11)), 'invalid_part');                        // more than announced
  assert.equal(await put(3, Buffer.alloc(10)), 'invalid_part');
  assert.equal(await put('x', Buffer.alloc(10)), 'invalid_part');
  assert.equal(await put('-1', Buffer.alloc(10)), 'invalid_part');
  for (const data of ['', '!!!!', 5, 'AAA=AAA=AAA=AAA=']) assert.equal((await c.put(`${A.url}/attachments/${id}/parts/2`, { data })).data.error, 'invalid_part');
  assert.equal((await c.put(`${A.url}/attachments/${id}/parts/2`, { data: 'A'.repeat(110_000) })).status, 413);
  assert.deepEqual((await finish(c, A, id)).data, { error: 'upload_incomplete', missing: 2 });
  assert.equal(await put(2, Buffer.alloc(10)), 200);
  assert.deepEqual((await finish(c, A, id)).data, { error: 'upload_incomplete', missing: 1 });
  assert.equal(await put(1, Buffer.alloc(PART, 1)), 200);
  assert.equal((await finish(c, A, id, { sha256: sha('x') })).data.error, 'file_corrupt');
  assert.equal((await finish(c, A, id, { sha256: 'x' })).data.error, 'invalid_field');
  assert.equal((await list(c, A)).unfinished.length, 1);
  assert.equal((await list(who['fa-mgr'], A)).unfinished.length, 0);
  assert.equal((await c.del(`${A.url}/attachments/${id}`)).status, 200);                // cancelled: no trace in the audit trail
  assert.equal(await partsLeft(id), 0);
  assert.equal(await count(`SELECT count(*)::int AS n FROM audit_log WHERE entity = 'attachment' AND entity_id = $1`, [id]), 0);

  for (const [s, e] of [[0, 'file_empty'], [10 * MB + 1, 'file_too_large'], [-1, 'invalid_field'], [1.5, 'invalid_field'], ['9', 'invalid_field'], [null, 'invalid_field']]) {
    assert.equal((await begin(c, A, 'a', s)).data.error, e);
  }
});

test('names: without folders and control characters, up to 200 characters', async () => {
  const c = who['fa-member'], tk = await A.newTask('names');
  for (const [given, stored] of [['C:\\Users\\x\\خطة.pdf', 'خطة.pdf'], ['../../etc/passwd', 'passwd'], ['a\r\nSet-Cookie: x\0.txt', 'aSet-Cookie: x.txt'],
    ['gpj.\u202Eexe.png', 'gpj.exe.png'], ['x\uD800y.txt', 'x\uFFFDy.txt'], ['"q".txt', '"q".txt']]) {
    const f = await upload(c, A, given, PNG, tk);
    assert.equal(f.name, stored);
    const d = (await raw(c, `${A.url}/attachments/${f.id}`)).headers.get('content-disposition');
    assert.equal(decodeURIComponent(d.split("UTF-8''")[1]), stored);
    assert.equal(d.split('"').length, 3);
  }
  assert.equal((await begin(c, A, 'a'.repeat(201), 5, tk)).data.error, 'field_too_long');
  for (const n of ['', '..', 'a/', '\0', '  ']) assert.equal((await begin(c, A, n, 5, tk)).data.error, 'field_required', JSON.stringify(n));
  assert.equal((await begin(c, A, 7, 5, tk)).data.error, 'invalid_field');
});

test('the type comes from the content: only real pictures are shown in a page', async () => {
  const c = who['fa-member'], tk = await A.newTask('types');
  const html = Buffer.from('<!doctype html><script>alert(1)</script>'), svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  const get = async (name, buf) => {
    const f = await upload(c, A, name, buf, tk), r = await raw(c, `${A.url}/attachments/${f.id}?inline=1`), d = await raw(c, `${A.url}/attachments/${f.id}`);
    assert.ok(r.body.equals(buf) && d.body.equals(buf));
    for (const x of [r, d]) assert.deepEqual([x.headers.get('x-content-type-options'), x.headers.get('content-security-policy')], ['nosniff', "sandbox; default-src 'none'"]);
    assert.match(d.headers.get('content-disposition'), /^attachment/);
    return [f.image, r.headers.get('content-type'), r.headers.get('content-disposition').split(';')[0]];
  };
  const no = [false, 'application/octet-stream', 'attachment'];
  assert.deepEqual(await get('photo.png', html), no);
  assert.deepEqual(await get('photo.png', svg), no);
  assert.deepEqual(await get('x.svg', svg), no);
  assert.deepEqual(await get('x.html', html), no);
  assert.deepEqual(await get('x.gif', Buffer.from('RIFF1234WAVE')), no);
  assert.deepEqual(await get('x.pdf', Buffer.from('%PDF-1.7 x')), [false, 'application/pdf', 'attachment']);
  assert.deepEqual(await get('x.html', PNG), [true, 'image/png', 'inline']);
  assert.deepEqual(await get('x', Buffer.from('ffd8ffe000', 'hex')), [true, 'image/jpeg', 'inline']);
  assert.deepEqual(await get('x', Buffer.from('GIF89a...')), [true, 'image/gif', 'inline']);
  assert.deepEqual(await get('x', Buffer.from('RIFF\n\n\n\nWEBPVP8 ')), [true, 'image/webp', 'inline']);
});

test('limits hold when many start at once, and count unfinished uploads', async () => {
  const tk = await B.newTask('limit'), c = [who['fb-member'], who['fb-other'], who['fb-mgr']];
  const many = await Promise.all(Array.from({ length: 30 }, (_, i) => begin(c[i % 3], B, `f${i}`, 10, tk)));
  assert.equal(many.filter(r => r.status === 201).length, 20);
  assert.ok(many.filter(r => r.status !== 201).every(r => r.data.error === 'too_many_files' && r.data.max === 20));
  assert.equal((await list(who['fb-mgr'], B, tk)).used.files, 20);
  // one that is given up makes room for one more
  const mine = (await list(who['fb-mgr'], B, tk)).unfinished[0];
  assert.equal((await who['fb-mgr'].del(`${B.url}/attachments/${mine.id}`)).status, 200);
  assert.equal((await begin(c[0], B, 'again', 10, tk)).status, 201);

  // 500 MB per project, over several tasks: 477 MB and a little are taken, so two of 10 MB fit
  const big = await B.newTask('big'), more = [await B.newTask('m1'), await B.newTask('m2')];
  const uid = (await who['fb-mgr'].get('/auth/me')).data.user.id;
  await t.pool.query(`INSERT INTO attachments(project_id, task_id, name, type, size, uploaded_by) VALUES ($1,$2,'x','x',$3,$4)`, [B.id, big.id, 477 * MB, uid]);
  const r = await Promise.all(Array.from({ length: 12 }, (_, i) => begin(c[i % 3], B, 'b' + i, 10 * MB, more[i % 2])));
  assert.equal(r.filter(x => x.status === 201).length, 2);
  assert.ok(r.filter(x => x.status !== 201).every(x => x.data.error === 'project_files_full' && x.data.left === 2.9));
  assert.equal((await begin(who['fa-member'], A, 'other project', 10 * MB)).status, 201);
  await t.pool.query('DELETE FROM attachments WHERE project_id = $1', [B.id]);
});

test('roles: who sees, adds, continues and deletes', async () => {
  const f = await upload(who['fa-member'], A, 'x.png', PNG), url = `${A.url}/attachments/${f.id}`;
  // a client sees nothing of a task
  assert.deepEqual([(await who['fa-client'].get(`${A.url}/tasks/${A.task.id}/attachments`)).status, (await raw(who['fa-client'], url)).status], [403, 403]);
  assert.equal((await raw(t.client(), url)).status, 401);
  assert.equal((await raw(who['fa-observer'], url)).status, 200);
  for (const c of [who['fa-observer'], who['fa-client']]) {
    assert.equal((await begin(c, A, 'a', 5)).status, 403);
    assert.equal((await c.del(url)).status, 403);
  }
  // an upload of someone else: not even a manager continues, finishes or cancels it
  const { id } = (await begin(who['fa-member'], A, 'mine.txt', 3)).data;
  for (const c of [who['fa-other'], who['fa-mgr'], admin]) {
    assert.equal((await part(c, A, id, 0, Buffer.from('abc'))).status, 404);
    assert.equal((await finish(c, A, id)).status, 404);
    assert.equal((await c.del(`${A.url}/attachments/${id}`)).status, 404);
  }
  assert.equal((await part(who['fa-other'], A, f.id, 0, PNG)).status, 403);
  assert.ok((await raw(who['fa-member'], url)).body.equals(PNG));

  assert.deepEqual((await who['fa-other'].del(url)).data, { error: 'forbidden', reason: 'not_uploader' });
  assert.equal(await partsLeft(f.id), 1);
  assert.equal((await who['fa-member'].del(url)).status, 200);
  assert.equal(await partsLeft(f.id), 0);
  assert.equal((await raw(who['fa-member'], url)).status, 404);
  const g = await upload(who['fa-member'], A, 'y.png', PNG);
  const both = await Promise.all([who['fa-mgr'].del(`${A.url}/attachments/${g.id}`), who['fa-member'].del(`${A.url}/attachments/${g.id}`)]);
  assert.deepEqual(both.map(x => x.status).sort(), [200, 404]);
  const rows = (await t.pool.query(`SELECT label, old_value FROM audit_log WHERE entity = 'attachment' AND action = 'remove' AND entity_id = $1`, [g.id])).rows;
  assert.deepEqual(rows, [{ label: 'y.png', old_value: { size: PNG.length, task: 'سر-fa (FA-1)' } }]);
});

test('nothing of another project is reachable', async () => {
  const f = await upload(who['fa-member'], A, 's.png', PNG), { id } = (await begin(who['fa-member'], A, 'open', 3)).data, c = who['fb-mgr'];
  for (const x of [f.id, id]) for (const base of [A.url, B.url]) {
    const url = `${base}/attachments/${x}`;
    const got = [(await raw(c, url)).status, (await c.del(url)).status, (await part(c, { url: base }, x, 0, Buffer.from('abc'))).status, (await finish(c, { url: base }, x)).status];
    assert.deepEqual(got, [404, 404, 404, 404], url);
  }
  assert.equal((await c.get(`${B.url}/tasks/${A.task.id}/attachments`)).status, 404);
  assert.equal((await begin(c, B, 'x', 5, A.task)).status, 404);
  await assert.rejects(t.pool.query(`INSERT INTO attachments(project_id, task_id, name, type, size, uploaded_by) VALUES ($1,$2,'x','x',1,1)`, [B.id, A.task.id]), /foreign key/);
  assert.equal(await partsLeft(f.id), 1);
  // every statement on project data names the project, except the job over all of them
  const src = fs.readFileSync(new URL('../src/services/attachments.js', import.meta.url), 'utf8');
  const all = [...src.matchAll(/`([^`]*)`|'((?:SELECT|INSERT|UPDATE|DELETE)[^']*)'/g)].map(m => m[1] ?? m[2]).filter(s => /\b(FROM|INTO|UPDATE)\s+(tasks|attachments|attachment_parts)\b/.test(s));
  assert.ok(all.length >= 10);
  assert.deepEqual(all.filter(s => !/project_id/.test(s)).map(s => s.slice(0, 40)), ['DELETE FROM attachments WHERE ready_at I']);
});

test('uploads left unfinished for a day are removed, others stay', async () => {
  const c = who['fa-member'], old = (await begin(c, A, 'old', 3)).data.id, fresh = (await begin(c, A, 'new', 3)).data.id, done = await upload(c, A, 'done', PNG);
  await part(c, A, old, 0, Buffer.from('abc'));
  await t.pool.query(`UPDATE attachments SET created_at = now() - interval '25 hours' WHERE id = ANY($1)`, [[old, done.id]]);
  assert.equal(await clean(t.pool), 1);
  assert.deepEqual([await partsLeft(old), await partsLeft(done.id)], [0, 1]);
  assert.equal((await part(c, A, old, 0, Buffer.from('abc'))).status, 404);
  assert.equal((await part(c, A, fresh, 0, Buffer.from('abc'))).status, 200);
  await c.del(`${A.url}/attachments/${fresh}`);
});

test('archived task, parent or project: files can be read, not changed', async () => {
  const c = who['fa-mgr'], tk = await A.newTask('archive'), f = await upload(c, A, 'a.png', PNG, tk), { id } = (await begin(c, A, 'open', 3, tk)).data;
  await part(c, A, id, 0, Buffer.from('abc'));
  const refused = async code => {
    const got = [await begin(c, A, 'x', 5, tk), await part(c, A, id, 0, Buffer.from('abc')), await finish(c, A, id), await c.del(`${A.url}/attachments/${f.id}`)];
    assert.deepEqual(got.map(r => [r.status, r.data.error]), Array(4).fill([409, code]));
    assert.equal((await list(c, A, tk)).files.length, 1);
    assert.ok((await raw(c, `${A.url}/attachments/${f.id}`)).body.equals(PNG));
  };
  for (const [path, code] of [[`/tasks/${tk.id}`, 'item_archived'], [`/components/${A.comp.id}`, 'parent_archived'], [`/groups/${A.group.id}`, 'parent_archived']]) {
    assert.equal((await c.post(`${A.url}${path}/archive`)).status, 200);
    await refused(code);
    assert.equal((await c.post(`${A.url}${path}/restore`)).status, 200);
  }
  assert.equal((await c.patch(A.url, { status: 'archived' })).status, 200);
  await refused('project_archived');
});
