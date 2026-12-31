import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { crc32, inflateRawSync } from 'node:zlib';
import { start } from './helper.js';

let t, admin, p, url, who = {}, texts, xlsx;
const unzip = b => { const out = {}; for (let at = 0; b.readUInt32LE(at) === 0x04034b50;) { const n = b.readUInt16LE(at + 26), size = b.readUInt32LE(at + 18), name = b.toString('utf8', at + 30, at + 30 + n), data = inflateRawSync(b.subarray(at + 30 + n, at + 30 + n + size)); assert.equal(crc32(data), b.readUInt32LE(at + 14)); out[name] = data.toString('utf8'); at += 30 + n + size; } return out; };
const download = async (c, q = '') => { const r = await fetch(t.base + url + '/report.xlsx' + q, { headers: { cookie: c.cookie() } }); return { r, files: r.ok ? unzip(Buffer.from(await r.arrayBuffer())) : null }; };

before(async () => {
  t = await start();
  texts = (await import('../src/services/report.js')).texts; xlsx = await import('../src/services/xlsx.js');
  await t.addUser('root', { admin: true }); admin = await t.signIn('root');
  p = (await admin.post('/projects', { code: 'ERP', name_ar: 'منظومة', name_en: 'System', start_date: '2020-01-01', due_date: '2020-03-01', labels: { task_en: 'Functions' } })).data; url = `/projects/${p.id}`;
  for (const role of ['manager', 'member', 'observer', 'client']) { const id = await t.addUser(role); await admin.post(url + '/members', { user_id: id, role }); who[role] = await t.signIn(role); who[role].id = id; }
  const g = (await admin.post(url + '/groups', { name_ar: 'م', name_en: 'Group <A> & "B"' })).data.id, c = (await admin.post(url + '/components', { group_id: g, name_ar: 'ك', name_en: 'Comp' })).data.id;
  const add = f => admin.post(url + '/tasks', { component_id: c, title_ar: 'مهمة', ...f });
  const a = (await add({ title_en: '=HYPERLINK("http://x";"y")', assignee_id: who.member.id, planned_due: '2020-02-02', effort_hours: 10 })).data;
  assert.equal((await admin.patch(`${url}/tasks/${a.id}`, { percent: 50, version: a.version })).status, 200);
  await add({ title_en: 'Second', depends_on: [a.id] });
  const gone = (await add({ title_en: 'Archived one' })).data;
  await admin.post(`${url}/tasks/${gone.id}/archive`);
  await admin.post(url + '/milestones', { name_ar: 'إطلاق', name_en: 'Launch', due_date: '2020-02-01' });
});
after(() => t.stop());

test('who may: managers and observers, members when it is given to them, clients never', async () => {
  for (const [role, status] of [['manager', 200], ['observer', 200], ['member', 403], ['client', 403]]) for (const u of ['/report', '/report.xlsx']) assert.equal((await fetch(t.base + url + u, { headers: { cookie: who[role].cookie() } })).status, status, role + u);
  assert.equal((await admin.patch('/permissions', { 'member:report.export': true })).status, 200);
  assert.equal((await who.member.get(url + '/report')).status, 200);
  assert.equal((await admin.patch('/permissions', { 'client:report.export': true })).data.error, 'permission_fixed');
});

test('the figures are those of the pages', async () => {
  const d = (await admin.get(url + '/report?tasks=all')).data, s = (await admin.get(url + '/schedule')).data, o = (await admin.get(url)).data;
  assert.deepEqual([d.schedule.pct, d.schedule.counts, d.schedule.forecast, d.tree.pct, d.tree.tasks], [s.pct, s.counts, s.forecast, o.pct, 2]);
  assert.deepEqual(d.tasks.map(x => [x.number, x.schedule.state, x.depends_on]), [[1, 'overdue', []], [2, 'no_date', [1]]]);
  assert.deepEqual(d.people.map(x => [x.name, x.open, x.overdue, x.hours_left]), [['member name', 1, 1, 5], [null, 1, 0, null]]);
  const n = async q => (await admin.get(url + '/report?tasks=' + q)).data.tasks.length;
  assert.deepEqual([await n('none'), await n('late'), await n('open'), await n('x'), await n('constructor')], [0, 1, 2, 0, 0]);
});

test('the Excel file: valid parts, real dates and percentages, text that stays text, recorded', async () => {
  const { r, files } = await download(admin, '?lang=en');
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="ERP-report-\d{4}-\d\d-\d\d\.xlsx"$/);
  assert.deepEqual([...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]), ['Summary', 'Structure', 'Functions', 'Milestones', 'People', 'Progress curve']);
  const s = files['xl/worksheets/sheet3.xml'];
  assert.ok(s.includes('t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;http://x&quot;;&quot;y&quot;)</t>') && !s.includes('<f>'));
  assert.ok(s.includes('Group &lt;A&gt; &amp; &quot;B&quot;') && !s.includes('Archived one'));
  assert.match(s, /<c r="L2" s="\d+"><v>43863<\/v>/);                                       // 2020-02-02
  assert.match(s, /<c r="I2" s="\d+"><v>0\.5<\/v>/);
  assert.ok(!s.includes('rightToLeft') && (await download(admin)).files['xl/worksheets/sheet3.xml'].includes('rightToLeft="1"'));
  const last = (await t.pool.query('SELECT project_id, action, entity, new_value FROM audit_log ORDER BY seq DESC LIMIT 1')).rows[0];
  assert.deepEqual(last, { project_id: p.id, action: 'export', entity: 'report', new_value: { rows: 2 } });
});

test('the writer: column letters, sheet names, characters XML cannot hold', () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(xlsx.column), ['A', 'Z', 'AA', 'ZZ', 'AAA']);
  const f = unzip(xlsx.workbook([{ name: 'a/b:*?[c]\\'.repeat(5), columns: [{}], head: ['x'], rows: [['ok\u0000\u0008\uD800 😀']] }, { name: 'Same', columns: [{}], head: null, rows: [] }, { name: 'same', columns: [{}], head: null, rows: [] }]));
  const names = [...f['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
  assert.ok(names[0].length <= 31 && !/[[\]:*?/\\]/.test(names[0]));
  assert.deepEqual(names.slice(1), ['Same', 'same 2']);
  assert.ok(f['xl/worksheets/sheet1.xml'].includes('>ok 😀<'));
});

test('words: both languages have the same', async () => {
  const keys = o => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? Object.keys(v).map(x => `${k}.${x}`) : [k])).sort();
  assert.deepEqual(keys(texts.ar), keys(texts.en));
});
