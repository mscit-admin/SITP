import assert from 'node:assert/strict';
import net from 'node:net';
import { deflateRawSync } from 'node:zlib';
import { after, before, test } from 'node:test';
import { PASSWORD, start } from './helper.js';
import * as sheet from '../../frontend/src/lib/sheet.js';
import { messages as base } from '../../frontend/src/i18n/messages.js';
import * as words from '../../frontend/src/i18n/admin/import.js';

const bytes = s => new TextEncoder().encode(s);
const read = s => sheet.readPeople(typeof s === 'string' ? bytes(s) : s);
const fails = (p, code, data = {}) => assert.rejects(p, e => { assert.equal(e.code, code); for (const [k, v] of Object.entries(data)) assert.equal(e.data[k], v); return true; });

// Enough of a document for the spreadsheets below; the page uses the DOMParser of the browser.
function parseXml(xml) {
  const node = (name = '', attributes = []) => ({ localName: name.replace(/^.*:/, ''), attributes, childNodes: [], parentNode: null,
    get textContent() { return this.childNodes.map(c => (typeof c === 'string' ? c : c.textContent)).join(''); },
    getElementsByTagNameNS(_, n) { return this.childNodes.flatMap(c => (typeof c === 'string' ? [] : [...(c.localName === n ? [c] : []), ...c.getElementsByTagNameNS(_, n)])); } });
  const plain = s => s.replace(/&(lt|gt|quot|amp);/g, (_, n) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[n]), root = node();
  let at = root;
  for (const [, text, end, name, attrs, self] of xml.replace(/<\?.*?\?>/gs, '').matchAll(/([^<]+)|<(\/?)([\w:]+)((?:\s+[\w:]+="[^"]*")*)\s*(\/?)>/g)) {
    if (text !== undefined) at.childNodes.push(plain(text));
    else if (end) at = at.parentNode;
    else { const n = node(name, [...attrs.matchAll(/([\w:]+)="([^"]*)"/g)].map(a => ({ localName: a[1].replace(/^.*:/, ''), value: plain(a[2]) }))); n.parentNode = at; at.childNodes.push(n); if (!self) at = n; }
  }
  return root;
}
function zip(files) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, text, size] of files) {
    const n = Buffer.from(name), data = deflateRawSync(Buffer.from(text)), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(8, 4); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(size ?? text.length, 18); h.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, data); list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, tail, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}
const xlsx = (rows, { strings = '', styles = '<styleSheet/>' } = {}) => zip([
  ['xl/workbook.xml', '<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="old" state="hidden" r:id="rId9"/><x:sheet name="a" r:id="rId3"/></x:sheets></x:workbook>'],
  ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId9" Target="worksheets/none.xml"/><Relationship Id="rId3" Target="/xl/worksheets/people.xml"/></Relationships>'],
  ['xl/sharedStrings.xml', `<sst>${strings}</sst>`], ['xl/styles.xml', styles], ['xl/worksheets/people.xml', `<worksheet><sheetData>${rows}</sheetData></worksheet>`]]);

test('csv: separators, quotes, line breaks, headings in both languages in any order', async () => {
  const want = [{ row: 2, full_name: 'Ali, "the" engineer', username: 'ali', phone: '0912345678', employee_no: '00042' }];
  for (const s of [',', ';', '\t']) {
    assert.deepEqual((await read(['Phone', 'E-mail', 'USER NAME', 'Full  name', 'Employee No.'].join(s) + '\r\n' + ['0912345678', '', 'ali', '"Ali, ""the""\nengineer"', '00042'].join(s) + '\r\n')).users, want, JSON.stringify(s));
  }
  const ar = await read('sep=;\r\nقائمة الموظفين;;\r\n;;\r\nالإدارة;إسم المستخدم;الاسم الكامل *;ملاحظات;اللغه;البريد الالكتروني\r\nالمالية;sara;سارة;x;إنجليزي;s@org.ly\r\n;;;;;\r\n;omar;;;French;');
  assert.deepEqual(ar, { ignored: ['ملاحظات'], users: [{ row: 5, department: 'المالية', username: 'sara', full_name: 'سارة', language: 'en', email: 's@org.ly' }, { row: 7, username: 'omar', language: 'French' }] });
  assert.deepEqual((await read(`name,username,phone,employee no\nA,a1,'+218911,"=""0007"""\nB,b1,="0912",1.2E+09`)).users.map(u => [u.phone, u.employee_no]), [['+218911', '0007'], ['0912', '1.2E+09']]);
  // the words the platform itself uses are recognised, so its template can be read back
  for (const l of ['ar', 'en']) assert.deepEqual(sheet.FIELDS.map(f => sheet.fieldOf(base[l][f])), sheet.FIELDS);
  assert.equal(sheet.fieldOf(base.ar.system_admin), null);
  assert.equal(sheet.fieldOf(base.en.system_admin), null);
});

test('encodings: UTF-8 with and without its mark, UTF-16, and Windows-1256', async () => {
  const text = 'الاسم الكامل,اسم المستخدم\r\nسارة,sara\r\n', want = [{ row: 2, full_name: 'سارة', username: 'sara' }];
  assert.deepEqual((await read(text)).users, want);
  assert.deepEqual((await read('\uFEFF' + text)).users, want);
  assert.deepEqual((await read(new Uint8Array(Buffer.from('\uFEFF' + text.replaceAll(',', '\t'), 'utf16le')))).users, want);
  const table = new Map(Array.from({ length: 256 }, (_, i) => [new TextDecoder('windows-1256').decode(Uint8Array.of(i)), i]));
  assert.deepEqual((await read(Uint8Array.from(text, c => table.get(c)))).users, want);
});

test('files that cannot be used are refused with a reason', async () => {
  const one = 'name,username\n';
  await fails(read(''), 'im_empty'); await fails(read(one), 'im_empty'); await fails(read(' \n,,\n'), 'im_empty');
  await fails(read('name,phone\nA,1'), 'im_headings');
  await fails(read('name,username,full name\nA,a,B'), 'im_column_twice', { field: 'full_name' });
  await fails(read(one + 'A,a\n"B,b\nC,c'), 'im_quotes', { row: 3 });
  const many = n => one + Array.from({ length: n }, (_, i) => `P,p${i}`).join('\n');
  assert.equal((await read(many(500))).users.length, 500);
  await fails(read(many(501)), 'im_too_many', { n: 501, max: 500 });
  await fails(read(new Uint8Array(sheet.LIMITS.bytes + 1)), 'im_too_big');
  await fails(read(Uint8Array.of(0xD0, 0xCF, 0x11, 0xE0, 0, 0)), 'im_old_excel');
  await fails(read('PK\x03\x04 nothing'), 'im_unreadable');
  // a small file that unpacks to a lot, and one that lies about its size
  const bomb = zip([['a', Buffer.alloc(30 * 1024 * 1024), 10]]);
  assert.ok(bomb.length < 100_000);
  await fails(sheet.unzip(bomb)('a'), 'im_unpacked');
  await fails(sheet.readPeople(xlsx('<!DOCTYPE x [<!ENTITY a "b">]>'), parseXml), 'im_unreadable');
});

test('xlsx: shared, rich and inline strings; numbers keep their digits and the zeros they show', async () => {
  const strings = '<si><t>Full name</t></si><si><t>Username</t></si><si><t>Phone</t></si><si><t>Employee number</t></si><si><r><t>Sara </t></r><r><t>&amp; co</t></r><rPh><t>no</t></rPh></si>';
  const styles = '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="0000000000"/></numFmts><cellStyleXfs><xf numFmtId="170"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/></cellXfs></styleSheet>';
  const f = xlsx(`<row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="s"><v>1</v></c><c r="D3" t="s"><v>2</v></c><c r="F3" t="s"><v>3</v></c></row>
    <row r="7"><c r="A7" t="s"><v>4</v></c><c r="B7" t="inlineStr"><is><t>sara</t></is></c><c r="D7" s="1"><v>912345678</v></c><c r="F7"><v>1.234567891E9</v></c><c r="XFD7"><v>1</v></c></row>
    <row><c t="str"><f>A1</f><v>Omar</v></c><c><v>1002</v></c><c/><c t="e"><v>#N/A</v></c></row>`, { strings, styles });
  assert.deepEqual((await sheet.readPeople(f, parseXml)).users, [{ row: 7, full_name: 'Sara & co', username: 'sara', phone: '0912345678', employee_no: '1234567891' }, { row: 8, full_name: 'Omar', username: '1002' }]);
});

test('what the page writes can be read back, as text and never as a formula', async () => {
  const f = sheet.writeXlsx({ name: 'a/b', rtl: true, head: ['Full name', 'Username', 'Phone'], rows: [['=HYPERLINK("x")&<b>', '00123', '+218 91'], ['سارة', 'sara', '']] });
  assert.deepEqual((await sheet.readPeople(f, parseXml)).users, [{ row: 2, full_name: '=HYPERLINK("x")&<b>', username: '00123', phone: '+218 91' }, { row: 3, full_name: 'سارة', username: 'sara' }]);
  assert.ok(!Buffer.from(f).toString('latin1').includes('<f>'));
});

test('batches stay under the limit of a request, and repeats are seen across them', () => {
  const people = Array.from({ length: 120 }, (_, i) => ({ row: i + 2, username: 'u' + i, full_name: 'س'.repeat(i < 60 ? 5 : 2000) })), list = sheet.batches(people, 50);
  assert.deepEqual(list.flat(), people);
  assert.ok(list.length > 4 && list.every(b => b.length <= 50 && Buffer.byteLength(JSON.stringify({ users: b })) < 100_000));
  const r = sheet.acrossFile([{ row: 2, user: { username: 'a', email: 'X@y.ly' }, problems: [] }, { row: 60, user: { username: 'b', email: 'x@y.ly' }, problems: [] }, { row: 61, user: { username: sheet.EXAMPLE }, problems: [] }]);
  assert.deepEqual(r.map(x => x.problems), [[], [{ field: 'email', code: 'repeated_in_file', row: 2 }], [{ field: 'username', code: 'example_row' }]]);
});

test('every reason of the reader has words', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../../frontend/src/lib/sheet.js', import.meta.url), 'utf8');
  const codes = [...src.matchAll(/(?:fail\(|code: )'(\w+)'/g)].map(m => 'err_' + m[1]);
  assert.ok(codes.length > 10);
  assert.deepEqual(codes.filter(c => !words.ar[c] || !words.en[c]), []);
});

// ---- the server ----
let t, admin, ali, p, smtp;
const box = [];
let refuse = null;
const sql = async (q, v) => (await t.pool.query(q, v)).rows, batch = c => c.repeat(24);
const count = async () => (await sql('SELECT count(*)::int AS n FROM users'))[0].n;
const codes = r => Object.fromEntries((r.data.rows ?? r.data.left_out).map(x => [x.row, x.problems.map(y => `${y.field}:${y.code}`)]));
before(async () => {
  smtp = net.createServer(s => {
    let data = false, to = '';
    s.on('error', () => {}); s.write('220 test\r\n');
    s.on('data', d => { for (const line of d.toString().split('\r\n').slice(0, -1)) {
      if (data) { if (line === '.') { data = false; box.push(to); s.write('250 ok\r\n'); } } else if (/^RCPT/i.test(line)) { to = line.match(/<(.*)>/)[1]; s.write(refuse?.(to) ?? '250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); } else s.write(/^QUIT/i.test(line) ? '221 bye\r\n' : '250 ok\r\n');
    } });
  });
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  t = await start();
  await t.addUser('root', { admin: true }); await t.addUser('ali');
  await sql(`UPDATE users SET email = 'Ali@org.ly', employee_no = 'E-7' WHERE username = 'ali'`);
  admin = await t.signIn('root'); ali = await t.signIn('ali');
  p = (await admin.post('/projects', { code: 'ERP', name_ar: 'م', name_en: 'P' })).data.id;
});
after(async () => { await t.stop(); smtp.close(); });

test('administrators only, no administrators from a file, limits of a request', async () => {
  const one = [{ row: 2, username: 'x1', full_name: 'X' }];
  for (const [u, b] of [['/check', { users: one }], ['', { users: one, batch: batch('a') }], [`/projects/${p}`, { users: one, batch: batch('a'), role: 'member' }], ['/invite', { user_ids: [1] }]]) {
    assert.equal((await ali.post('/users/import' + u, b)).status, 403, u);
    assert.equal((await t.client().post('/users/import' + u, b)).status, 401, u);
  }
  for (const f of ['is_system_admin', 'is_active', 'password_hash', 'id', '__proto__x']) {
    for (const u of ['/check', '']) assert.deepEqual((await admin.post('/users/import' + u, { users: [{ ...one[0], [f]: true }], ...(u ? {} : { batch: batch('a') }) })).data, { error: 'unknown_field', field: f });
  }
  const many = n => Array.from({ length: n }, (_, i) => ({ row: i + 2, username: 'u' + i, full_name: 'U' }));
  assert.equal((await admin.post('/users/import/check', { users: many(50) })).status, 200);
  for (const users of [many(51), [], 'x', [1], [{ ...one[0], row: 0 }], [one[0], one[0]]]) assert.equal((await admin.post('/users/import/check', { users })).data.error, 'invalid_field');
  assert.equal((await admin.post('/users/import', { users: one })).data.error, 'field_required');
  assert.equal((await admin.post('/users/import', { users: one, batch: 'short' })).data.error, 'invalid_field');
  assert.equal((await admin.post('/users/import', { users: one, batch: batch('a'), role: 'member' })).data.error, 'unknown_field');
  assert.equal((await admin.post('/users/import', { users: one, batch: batch('a'), invite: true })).data.error, 'email_off');
  assert.equal(await count(), 2);
});

test('dry run: every problem of every row, by the rules of one account; nothing is written', async () => {
  const r = await admin.post('/users/import/check', { users: [
    { row: 2, username: 'Fine.One', full_name: 'Fine', phone: '٠٩١٢٣٤٥٦٧٨', employee_no: '0042', language: 'en' },
    { row: 3, username: 'a b', email: 'nope', phone: 'call me', language: 'French' },
    { row: 4, username: 'ALI', full_name: 'A', email: 'ali@ORG.ly', employee_no: 'e-7' },
    { row: 5, username: 'fine.one', full_name: 'Again', employee_no: '0042' },
    { row: 6, full_name: 'x'.repeat(151), employee_no: '1.2E+09', phone: '9.12E+08' }] });
  assert.deepEqual(codes(r), { 2: [], 3: ['username:invalid_username', 'email:invalid_email', 'phone:invalid_phone', 'language:invalid_field', 'full_name:field_required'], 4: ['username:username_taken', 'email:email_taken', 'employee_no:employee_no_taken'],
    5: ['username:repeated_in_file', 'employee_no:repeated_in_file'], 6: ['full_name:field_too_long', 'employee_no:number_shortened', 'phone:number_shortened', 'username:field_required'] });
  assert.deepEqual(r.data.rows[0].user, { username: 'fine.one', full_name: 'Fine', phone: '0912345678', employee_no: '0042', language: 'en' });
  assert.equal(r.data.rows[3].problems[0].row, 2);
  assert.equal(await count(), 2);
  assert.equal((await sql(`SELECT 1 FROM audit_log WHERE entity = 'user'`)).length, 0);
});

test('import: accounts with one-time passwords and an audit row each; rows with problems are left out; accounts that exist stay as they are', async () => {
  const before = await sql(`SELECT * FROM users WHERE username = 'ali'`);
  const r = await admin.post('/users/import', { batch: batch('b'), users: [{ row: 2, username: 'huda', full_name: 'هدى', phone: '0911111111', employee_no: '0001' }, { row: 3, username: 'ali', full_name: 'Changed' }, { row: 4, username: 'nuri', full_name: '=1+1' }] });
  assert.equal(r.status, 201);
  assert.deepEqual([r.data.created.map(x => x.row), codes(r)], [[2, 4], { 3: ['username:username_taken'] }]);
  assert.ok(!('password_hash' in r.data.created[0].user) && r.data.created.every(x => !x.user.is_system_admin && x.user.must_change_password));
  assert.deepEqual(await sql(`SELECT * FROM users WHERE username = 'ali'`), before);
  const login = await t.client().post('/auth/login', { username: 'huda', password: r.data.created[0].temporary_password });
  assert.equal(login.status, 200);
  const log = await sql(`SELECT label, new_value, username FROM audit_log WHERE entity = 'user' AND action = 'create' ORDER BY seq`);
  assert.deepEqual(log[0], { label: 'huda', username: 'root', new_value: { full_name: 'هدى', username: 'huda', phone: '0911111111', employee_no: '0001', import: batch('b') } });
  assert.equal(log.length, 2);
  assert.ok(!JSON.stringify(log).includes(r.data.created[0].temporary_password));
  assert.equal((await admin.get('/audit/verify')).status, 200);
});

test('a batch that is repeated makes nobody twice and gives a password that works', async () => {
  const body = { batch: batch('c'), role: 'member', users: ['r1', 'r2', 'r3'].map((username, i) => ({ row: i + 2, username, full_name: username, email: username + '@org.ly' })) }, url = `/users/import/projects/${p}`, n = await count();
  const first = await admin.post(url, body), again = await admin.post(url, body);
  assert.deepEqual([first.data.created.length, again.data.created.length, again.data.left_out, await count()], [3, 3, [], n + 3]);
  assert.equal((await t.client().post('/auth/login', { username: 'r1', password: first.data.created[0].temporary_password })).status, 401);
  assert.equal((await t.client().post('/auth/login', { username: 'r1', password: again.data.created[0].temporary_password })).status, 200);
  // in use by now: its password is left alone
  const third = await admin.post(url, body);
  assert.deepEqual(third.data.created.map(x => 'temporary_password' in x), [false, true, true]);
  // the same people from another batch, or another administrator, are taken
  assert.equal((await admin.post(url, { ...body, batch: batch('d') })).data.left_out.length, 3);
  await t.addUser('root2', { admin: true });
  assert.equal((await (await t.signIn('root2')).post(url, body)).data.created.length, 0);
  // both at the same moment
  const twin = { batch: batch('e'), users: [{ row: 2, username: 'tw1', full_name: 'T' }, { row: 3, username: 'tw2', full_name: 'T' }] };
  const both = await Promise.all([1, 2, 3].map(() => admin.post('/users/import', twin)));
  assert.deepEqual(both.map(x => [x.status, x.data.created.length]), [[201, 2], [201, 2], [201, 2]]);
  assert.equal((await sql(`SELECT 1 FROM users WHERE username LIKE 'tw_'`)).length, 2);
  // two batches that share a name, in opposite order, next to an account made by hand
  const x = (c, names) => admin.post('/users/import', { batch: batch(c), users: names.map((username, i) => ({ row: i + 2, username, full_name: 'X' })) });
  const race = await Promise.all([x('f', ['s1', 's2', 's3']), x('g', ['s3', 's2', 's1', 's4']), admin.post('/users', { username: 's2', full_name: 'By hand' })]);
  assert.deepEqual(race.slice(0, 2).map(r => r.status), [201, 201]);
  assert.equal((await sql(`SELECT 1 FROM users WHERE username IN ('s1','s2','s3','s4')`)).length, 4);
  assert.equal(race[0].data.created.length + race[1].data.created.length + (race[2].status === 201 ? 1 : 0), 4);
});

test('project: everybody with one role, by the rules of adding a member; all or nothing', async () => {
  const users = [{ row: 2, username: 'm1', full_name: 'M1' }, { row: 3, username: 'm2', full_name: 'M2' }, { row: 4, username: 'ali', full_name: 'A' }], go = (id, role, c) => admin.post(`/users/import/projects/${id}`, { users, role, batch: batch(c) });
  assert.equal((await go(p, 'admin', 'h')).data.error, 'invalid_field');
  assert.equal((await admin.post(`/users/import/projects/${p}`, { users, batch: batch('h') })).data.error, 'field_required');
  assert.equal((await go(999999, 'member', 'h')).data.error, 'project_not_found');
  const old = (await admin.post('/projects', { code: 'OLD', name_ar: 'ق', name_en: 'Old' })).data.id;
  assert.equal((await admin.patch(`/projects/${old}`, { status: 'archived' })).status, 200);
  const n = await count();
  assert.equal((await go(old, 'member', 'h')).data.error, 'project_archived');
  assert.equal(await count(), n);
  for (const [i, role] of ['manager', 'member', 'observer', 'client'].entries()) {
    const r = await admin.post(`/users/import/projects/${p}`, { role, batch: batch('i') + i, users: users.map(u => ({ ...u, username: u.username === 'ali' ? 'ali' : u.username + role })) });
    assert.equal(r.data.created.length, 2);
    assert.deepEqual((await sql(`SELECT m.role FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 AND u.username LIKE 'm_' || $2`, [p, role])).map(x => x.role), [role, role]);
  }
  assert.equal((await sql(`SELECT 1 FROM project_members m JOIN users u ON u.id = m.user_id WHERE u.username = 'ali'`)).length, 0);       // left out means left out here too
  assert.equal((await sql(`SELECT 1 FROM audit_log WHERE entity = 'member' AND action = 'create' AND project_id = $1 AND label LIKE 'm_observer'`, [p])).length, 2);
});

test('invitations: no password is shown for those who get a link; each answer says who did not get one', async () => {
  assert.equal((await admin.post('/users/import/invite', { user_ids: [1] })).data.error, 'email_off');
  assert.equal((await admin.patch('/email', { host: '127.0.0.1', port: smtp.address().port, security: 'none', from_address: 'pmp@org.ly', base_url: 'https://pmp.org.ly', enabled: true, current_password: PASSWORD })).status, 200);
  const r = await admin.post('/users/import', { batch: batch('j'), invite: true, users: [{ row: 2, username: 'i1', full_name: 'I', email: 'i1@org.ly' }, { row: 3, username: 'i2', full_name: 'I', email: 'i2@org.ly' }, { row: 4, username: 'i3', full_name: 'I' }] });
  assert.deepEqual(r.data.created.map(x => 'temporary_password' in x), [false, false, true]);
  assert.equal(box.length, 0);
  const [a, b, c] = r.data.created.map(x => x.user.id), aliId = (await sql(`SELECT id FROM users WHERE username = 'ali'`))[0].id;
  refuse = to => (to.startsWith('i2') ? '550 no\r\n' : null);
  const sent = (await admin.post('/users/import/invite', { user_ids: [a, b, c, aliId] })).data.results;
  assert.deepEqual(sent.map(x => [x.user_id, x.error]), [[a, null], [b, 'mail_recipient'], [c, 'user_without_email'], [aliId, 'already_signed_in']]);
  assert.equal(sent[1].server, false);
  assert.deepEqual(box, ['i1@org.ly']);
  assert.deepEqual((await sql('SELECT user_id FROM password_links')).map(x => x.user_id), [a]);
  refuse = null;
  assert.equal((await admin.post('/users/import/invite', { user_ids: [b] })).data.results[0].error, null);
  assert.equal((await sql(`SELECT 1 FROM audit_log WHERE action = 'send_link'`)).length, 2);
  for (const user_ids of [[], [a, a], [1, 2, 3, 4, 5], ['1'], 'x']) assert.equal((await admin.post('/users/import/invite', { user_ids })).data.error, 'invalid_field');
  await sql(`UPDATE app_settings SET value = value || '{"port": 1}' WHERE key = 'email'`);
  (await import('../src/services/settings.js')).forgetSettings();
  assert.deepEqual((await admin.post('/users/import/invite', { user_ids: [b] })).data.results, [{ user_id: b, error: 'mail_connect', server: true }]);
});
