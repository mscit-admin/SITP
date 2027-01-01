// The search across everything: what each person finds is compared with what the pages let them read, in every state.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, admin, S, A, B, old, secret, apart, thread, foreign;
const id = {}, c = {}, everyone = ['root', 'root2', 'mgr', 'ali', 'sami', 'obs', 'cust', 'out', 'left', 'nobody'];
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const db = (sql, p) => t.pool.query(sql, p).then(r => r.rows);
const say = async (who, conv, text) => ok(await c[who].post(conv + '/messages', { text }), 201).id;
const plain = parts => parts.join('');
const marked = parts => parts.filter((_, i) => i % 2);
const find = async (who, q, more = '') => ok(await c[who].get(`/search?q=${encodeURIComponent(q)}${more}`)).results;
// all pages of one type
const all = async (who, q, type) => {
  const rows = [];
  for (let next = null; ;) {
    const r = (await find(who, q, `&type=${type}${next ? '&before=' + next : ''}`))[type];
    assert.ok(!r.slow);
    rows.push(...r.rows);
    if (!(next = r.next)) return rows;
  }
};
const ids = rows => rows.map(r => r.id).sort((a, b) => a - b);

async function file(projectId, taskId, name, { ready = true, by = id.mgr } = {}) {
  return (await db(`INSERT INTO attachments(project_id, task_id, name, type, size, uploaded_by, ready_at) VALUES ($1,$2,$3,'application/pdf',1,$4,${ready ? 'now()' : 'NULL'}) RETURNING id`, [projectId, taskId, name, by]))[0].id;
}
async function project(code, people) {
  const p = ok(await admin.post('/projects', { code, name_ar: 'كلمة مشتركة ' + code, name_en: 'Needle ' + code, description: 'about ' + code }), 201), url = '/projects/' + p.id;
  for (const [who, role] of Object.entries(people)) ok(await admin.post(url + '/members', { user_id: id[who], role }), 201);
  const g = ok(await admin.post(url + '/groups', { name_ar: 'م', name_en: 'G' }), 201), k = ok(await admin.post(url + '/components', { name_ar: 'ك', name_en: 'C', group_id: g.id }), 201);
  const add = async f => ok(await admin.post(url + '/tasks', { title_ar: 'عنوان', title_en: 'title', component_id: k.id, ...f }), 201);
  const tasks = [await add({ title_en: 'needle ' + code }), await add({ description: 'deep inside is a needle of ' + code }), await add({ title_en: 'archived needle' })];
  for (const x of tasks) { ok(await admin.post(`${url}/tasks/${x.id}/notes`, { text: `a needle note in ${code}` }), 201); await file(p.id, x.id, `needle-${code}.pdf`); }
  await file(p.id, tasks[0].id, `needle-unfinished.pdf`, { ready: false });
  ok(await admin.post(`${url}/tasks/${tasks[2].id}/archive`));
  const general = (await db('SELECT id FROM channels WHERE project_id = $1', [p.id]))[0].id, other = ok(await admin.post(url + '/channels', { name: 'extra' }), 201).id;
  await say('root', `${url}/channels/${general}`, 'needle in general of ' + code);
  await say('root', `${url}/channels/${other}`, 'needle in extra of ' + code);
  const gone = await say('root', `${url}/channels/${general}`, 'needle that was deleted');
  ok(await admin.del(`${url}/channels/${general}/messages/${gone}`));
  ok(await admin.post(`${url}/channels/${other}/archive`));
  return { id: p.id, url, add, tasks, component: k, group: g, general, ch: `${url}/channels/${general}` };
}

before(async () => {
  t = await start({ API_RATE_LIMIT: '3000' });
  S = await import('../src/services/search.js');
  for (const u of everyone) { id[u] = await t.addUser(u, { admin: u.startsWith('root') }); c[u] = await t.signIn(u); }
  admin = c.root;
  A = await project('AA', { mgr: 'manager', ali: 'member', sami: 'member', obs: 'observer', cust: 'client', left: 'member' });
  B = await project('BB', { out: 'manager', obs: 'client' });
  old = await project('OLD', { ali: 'member', cust: 'client' });
  // a private channel: sami comes after the first message
  const g = ok(await c.mgr.post('/chat/groups', { name: 'board', members: [id.ali, id.left] }), 201).id;
  secret = '/chat/groups/' + g;
  await say('mgr', secret, 'needle before sami came');
  ok(await c.mgr.post(secret + '/members', { user_ids: [id.sami] }));
  await say('mgr', secret, 'needle after sami came');
  const h = ok(await c.mgr.post('/chat/groups', { name: 'of the project', project_id: A.id, members: [id.ali, id.left] }), 201).id;
  apart = '/chat/groups/' + h;
  await say('mgr', apart, 'needle in the private channel of a project');
  thread = '/chat/threads/' + ok(await c.ali.post('/chat/threads', { user_id: id.sami })).id;
  await say('ali', thread, 'needle between two people');
  foreign = '/chat/threads/' + ok(await c.left.post('/chat/threads', { user_id: id.mgr })).id;
  await say('left', foreign, 'needle to my manager');
  ok(await admin.del(`${A.url}/members/${id.left}`));
  ok(await admin.patch(old.url, { status: 'archived' }));
});
after(() => t.stop());

// What a person can read through the routes of the pages, for every project, conversation and task there is.
async function readable(who) {
  const out = { project: [], task: [], file: [], note: [], message: [] }, get = async u => { const r = await c[who].get(u); return r.status === 200 ? r.data : null; }, has = s => /needle/i.test(s);
  for (const p of [A, B, old]) {
    if ((await get(p.url))) out.project.push(p.id);
    for (const x of (await get(p.url + '/tasks?archived=1&limit=200'))?.tasks ?? []) if (has(x.title_ar + x.title_en + x.description)) out.task.push(x.id);
    for (const x of p.tasks) {
      for (const n of (await get(`${p.url}/tasks/${x.id}/notes`))?.notes ?? []) if (has(n.text)) out.note.push(n.id);
      for (const f of (await get(`${p.url}/tasks/${x.id}/attachments`))?.files ?? []) if (has(f.name)) out.file.push(f.id);
    }
  }
  const conversations = [...await db(`SELECT '/projects/' || project_id || '/channels/' || id AS u FROM channels`), ...await db(`SELECT '/chat/groups/' || id AS u FROM chat_groups`), ...await db(`SELECT '/chat/threads/' || id AS u FROM direct_threads`)];
  for (const { u } of conversations) for (const m of (await get(u + '/messages'))?.messages ?? []) if (has(m.text)) out.message.push(m.id);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.sort((a, b) => a - b)]));
}
async function same(state) {
  const seen = {};
  for (const who of everyone) {
    const should = seen[who] = await readable(who);
    for (const type of S.TYPES) assert.deepEqual(ids(await all(who, 'needle', type)), should[type], `${state}: ${who}, ${type}`);
  }
  return seen;
}
const counts = x => S.TYPES.map(k => x[k].length);

test('every person finds exactly what the pages show them', async () => {
  const seen = await same('at the start');
  // the comparison is worth something only if the answers differ; projects, tasks, files, notes, messages
  assert.deepEqual(counts(seen.root), [3, 9, 9, 9, 6], 'an administrator: no private conversation of others');
  assert.deepEqual(counts(seen.mgr), [1, 3, 3, 3, 6]);
  assert.deepEqual(counts(seen.ali), [2, 6, 6, 6, 8]);
  assert.deepEqual(counts(seen.sami), [1, 3, 3, 3, 4], 'the message from before they joined is missing');
  assert.deepEqual(counts(seen.obs), [2, 3, 3, 3, 2], 'a client in the second project: its name only');
  assert.deepEqual(counts(seen.cust), [2, 0, 0, 0, 0]);
  assert.deepEqual(counts(seen.out), [1, 3, 3, 3, 2]);
  assert.deepEqual(counts(seen.nobody), [0, 0, 0, 0, 0]);
  assert.deepEqual(counts(seen.left).slice(0, 4), [0, 0, 0, 0]);
  const texts = (await all('left', 'needle', 'message')).map(m => plain(m.snippet));
  assert.ok(texts.includes('needle to my manager') && !texts.some(x => x.includes('project') || x.includes('general')));
});

test('the same when access changes: blocked, read only, roles, a lost project, conversations off, the group of an archived project', async () => {
  const rule = async (who, access) => ok(await admin.patch('/chat-admin/users/' + id[who], { access }));
  await rule('ali', 'blocked'); await rule('sami', 'read');
  let seen = await same('blocked and read only');
  assert.equal(seen.ali.message.length, 0); assert.equal(seen.sami.message.length, 4); assert.equal(seen.ali.task.length, 6);
  await rule('ali', 'normal'); await rule('sami', 'normal');

  ok(await admin.patch('/permissions', { 'member:chat.post': false, 'member:chat.use': false }));
  seen = await same('members without conversations');
  assert.equal(seen.ali.message.length, 1, 'their direct messages stay');
  ok(await admin.post('/permissions/restore-defaults'));

  ok(await admin.patch(`${A.url}/members/${id.ali}`, { role: 'client' }));
  seen = await same('a member became a client');
  assert.deepEqual([seen.ali.project.length, seen.ali.task.length], [2, 3]);
  ok(await admin.patch(`${A.url}/members/${id.ali}`, { role: 'member' }));

  ok(await admin.patch('/chat-admin/settings', { enabled: false }));
  seen = await same('conversations off');
  assert.ok(everyone.every(w => !seen[w].message.length));
  ok(await admin.patch('/chat-admin/settings', { enabled: true }));

  ok(await admin.post(`${A.url}/groups/${A.group.id}/archive`)); await same('a group of tasks archived');
  ok(await admin.post(`${A.url}/groups/${A.group.id}/restore`));
  ok(await admin.patch(A.url, { status: 'archived' })); await same('the project archived');
  ok(await admin.patch(A.url, { status: 'active' }));
  await same('as before');
});

test('archived things are marked, and each result says where it is', async () => {
  const tasks = await all('ali', 'needle', 'task'), by = x => tasks.find(r => r.id === x);
  assert.deepEqual([by(A.tasks[0].id).archived, by(A.tasks[2].id).archived, by(old.tasks[0].id).project_archived, by(A.tasks[0].id).project_archived], [false, true, true, false]);
  assert.deepEqual([by(A.tasks[0].id).project_code, by(A.tasks[0].id).number], ['AA', 1]);
  const note = (await all('ali', 'needle', 'note')).find(n => n.project_id === A.id && n.number === 1);
  assert.deepEqual([note.who, note.task_en, plain(note.snippet), marked(note.snippet)], ['root name', 'needle AA', 'a needle note in AA', ['needle']]);
  const said = await all('sami', 'needle', 'message');
  assert.deepEqual(said.map(m => [!!m.channel_id, m.channel_general, m.group_name, m.other, m.archived]).sort(), [[false, null, 'board', null, false], [false, null, null, 'ali name', false], [true, false, null, null, true], [true, true, null, null, false]].sort());
  assert.ok(!JSON.stringify(await find('cust', 'about')).includes('about'), 'a client sees no description, and does not find it either');
  assert.deepEqual(marked((await find('ali', 'about AA')).project.rows[0].snippet), ['about', 'AA']);
});

test('the order: number, title, text; the newest first; several pages without gaps or repeats', async () => {
  const made = [];
  for (let i = 0; i < 47; i++) made.push((await db(`INSERT INTO tasks(project_id, component_id, title_ar, title_en, description) VALUES ($1,$2,'x',$3,$4) RETURNING id, number`, [A.id, A.component.id, i % 2 ? 'zebra' : 'other', i % 2 ? '' : 'a zebra'])).at(0));
  const title = made.filter((_, i) => i % 2).map(x => x.id).reverse(), text = made.filter((_, i) => !(i % 2)).map(x => x.id).reverse();
  assert.deepEqual((await all('ali', 'zebra', 'task')).map(x => x.id), [...title, ...text]);
  const few = (await find('ali', 'zebra')).task;
  assert.deepEqual([few.rows.length, typeof few.next], [S.EACH, 'string']);
  const first = (await find('ali', 'zebra', '&type=task')).task;
  assert.equal(first.rows.length, S.PAGE);
  // a number: first the task itself, wherever it is, then the texts with it
  await A.add({ title_en: 'about AA-2 and 2 more things' });
  const rows = await all('ali', 'aa-2', 'task');
  assert.deepEqual([rows[0].id, rows.length, rows[0].snippet], [A.tasks[1].id, 2, undefined]);
  assert.deepEqual(ids(await all('ali', '2', 'task')), [A.tasks[1].id, old.tasks[1].id].sort((a, b) => a - b), 'one figure: the number only, in every project of theirs');
  assert.deepEqual(ids(await all('ali', '٢', 'task')), ids(await all('ali', '2', 'task')));
  assert.deepEqual((await all('ali', 'ＡＡ-2', 'task')), []);
  assert.deepEqual(await all('ali', 'BB-2', 'task'), [], 'not a project of theirs');
  assert.equal((await all('out', 'BB-2', 'task'))[0].number, 2);
  assert.equal((await find('ali', 'AA')).project.rows[0].id, A.id);
});

test('Arabic is normalised, all words have to match in any order, and signs are only signs', async () => {
  const say1 = text => say('ali', A.ch, text), hit = async (q, n = 1) => { const r = await all('ali', q, 'message'); assert.equal(r.length, n, q); return r[0]; };
  await say1('راجع أحمَد المدرسـةَ على المستوى ٢٥ Étude');
  for (const q of ['احمد', 'أَحْمد', 'المدرسه', 'مدرسة', 'المستوي', '25', '٢٥', 'ÉTUDE', 'مدرسه احمد', 'احمد  مدرسه', 'étude راجع']) await hit(q);
  assert.deepEqual(marked((await hit('مدرسه احمد')).snippet), ['أحمَد', 'مدرسـةَ']);
  for (const q of ['احمد غائب', 'محمد احمد']) await hit(q, 0);
  await say1(String.raw`100% done_now a\b (x|y)+ [z] $^ .* c{2} ?q`);
  for (const q of ['100%', '100% done_now', String.raw`a\b`, '(x|y)+', '[z]', '$^', '.*', 'c{2}', '?q']) assert.ok((await hit(q)).snippet.join('').startsWith('100%'), q);
  for (const q of ['10%0', 'doneXnow', '__', '%%', '..', 'a.b', '***:x', '(?i)x']) await hit(q, 0);
  // what the database compares by, and the patterns, agree on every letter of both alphabets
  const letters = [...Array(0x6ff - 0x600)].map((_, i) => String.fromCharCode(0x600 + i)).join('').match(/./gu).concat([...'aAzZ09éÉßñÑ%_\\.*+-']);
  const pairs = letters.flatMap(a => ['ا', 'أ', 'إ', 'آ', 'ي', 'ى', 'ئ', 'ه', 'ة', '5', '٥', '۵', 'a', 'A', 'é', a].map(b => [`k${a}k`, `k${b}k`]));
  for (const [q] of pairs.filter((_, i) => i % 16 === 0)) {
    const { words } = await S.readSearch(q), mine = pairs.filter(p => p[0] === q).map(p => p[1]);
    for (const r of await db(`SELECT x, x ~* $2 AS found, strpos(pmp_plain(x), pmp_plain($3)) > 0 AS should FROM unnest($1::text[]) x`, [mine, words[0], q])) {
      assert.equal(r.found, r.should, `${q} in ${r.x}`);
      assert.equal(new RegExp(words[0], 'iu').test(r.x), r.should, `marked: ${q} in ${r.x}`);
    }
  }
});

test('snippets: around the match, never markup, whole characters', async () => {
  const long = 'كلام '.repeat(300) + 'هنا <b>هدف</b> نادر ' + 'بعده '.repeat(300), words = (await S.readSearch('نادر هدف')).words, s = S.snippet(long, words);
  assert.ok(plain(s).length < 220 && plain(s).startsWith('…') && plain(s).endsWith('…'));
  assert.deepEqual(marked(s), ['هدف', 'نادر']);
  assert.ok(plain(s).includes('<b>هدف</b>'), 'text stays text');
  assert.deepEqual(S.snippet('short needle', ['needle']), ['short ', 'needle', '']);
  const far = 'one ' + 'x '.repeat(300) + 'one two', both = (await S.readSearch('one two')).words;
  assert.deepEqual(marked(S.snippet(far, both)), ['one', 'two'], 'the piece where both are');
  for (let n = 120; n < 140; n++) assert.ok(plain(S.snippet('needle' + 'x'.repeat(n) + '😀'.repeat(40), ['needle'])).isWellFormed(), n);
});

test('what is refused, and a question nobody can answer in time', async () => {
  const err = async (q, code) => { const r = await c.ali.get('/search' + q); assert.deepEqual([r.status, r.data.error], [400, code], q); };
  for (const q of ['', '?q=', '?q=a', '?q=a%20b', '?q=%D9%8E%D9%8E%D9%8E', '?q=%E2%80%AE%00a', '?q[]=ab']) await err(q, 'search_short');
  await err('?q=ab&type=user', 'invalid_field'); await err('?q=ab&type=task&before=x', 'invalid_field'); await err('?q=ab&before=1-5', 'invalid_field'); await err('?q=ab&type=task&before=1-99999999999', 'invalid_field');
  assert.equal((await t.client().get('/search?q=needle')).status, 401);
  assert.equal((await c.ali.get('/search?q=' + 'ab%20'.repeat(200))).status, 200, 'too long: the beginning counts');
  const lock = await t.pool.connect();
  try {
    await lock.query('BEGIN'); await lock.query('LOCK TABLE task_notes IN ACCESS EXCLUSIVE MODE');
    const at = Date.now(), r = await find('ali', 'needle');
    assert.ok(Date.now() - at < S.BUDGET + 1500);
    assert.deepEqual([r.note, r.task.rows.length > 0], [{ rows: [], next: null, slow: true }, true], 'the others are there');
  } finally { await lock.query('ROLLBACK'); lock.release(); }
});

test('one person uses one connection, a question that is not waited for is dropped, and there is a limit a minute', async () => {
  let now = 0, most = 0, ran = [];
  const job = (k, user = 1, gone = false) => S.inTurn(user, () => gone, async () => { most = Math.max(most, ++now); await new Promise(r => setTimeout(r, 15)); now--; ran.push(k); return k; });
  assert.deepEqual(await Promise.all([job('a'), job('b', 1, true), job('c')]), ['a', null, 'c']);
  assert.deepEqual([most, ran], [1, ['a', 'c']]);
  await assert.rejects(S.inTurn(1, () => false, async () => { throw new Error('x'); })); assert.equal(await job('d'), 'd');
  const r = [];
  for (let i = 0; i < 601; i++) r.push((await c.nobody.get('/search?q=a')).status);
  assert.ok(r.slice(0, 300).every(s => s === 400)); assert.equal(r.at(-1), 429);
  assert.equal((await c.nobody.get('/projects')).status, 200);
});
