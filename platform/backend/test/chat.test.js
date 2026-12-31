// Conversations: who reads and writes what, unread counts, mentions, signals, and two people at the same moment.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { ar, en } from '../../frontend/src/i18n/talk/chat.js';
import { start } from './helper.js';

let t, admin, A, B, live;
const id = {}, c = {}, open = [];
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const err = async (r, status, code) => { r = await r; assert.deepEqual([r.status, r.data.error], [status, code], JSON.stringify(r.data)); return r.data; };
const db = (sql, p) => t.pool.query(sql, p).then(r => r.rows);

async function project(code, people) {
  const pid = ok(await admin.post('/projects', { code, name_ar: 'م ' + code, name_en: code }), 201).id, url = `/projects/${pid}`;
  const p = { id: pid, url, code, add: async (who, role) => ok(await admin.post(url + '/members', { user_id: id[who], role }), 201), drop: async who => ok(await admin.del(`${url}/members/${id[who]}`)) };
  for (const [who, role] of Object.entries(people)) await p.add(who, role);
  p.general = (await db('SELECT id FROM channels WHERE project_id = $1 AND is_general', [pid]))[0].id;
  p.ch = `${url}/channels/${p.general}`;
  return p;
}
const say = async (who, conv, text, extra = {}) => ok(await who.post(conv + '/messages', { text, ...extra }), 201);
const texts = async (who, conv) => ok(await who.get(conv + '/messages')).messages.map(m => m.text);
const badge = async who => ok(await who.get('/chat/unread')).unread;
const read = async (who, conv, last_id) => ok(await who.post(conv + '/read', { last_id }));
const thread = async (who, other) => '/chat/threads/' + ok(await who.post('/chat/threads', { user_id: id[other] })).id;
const contacts = async who => ok(await who.get('/chat/people')).people.map(p => p.username);
const channel = async (who, cid) => ok(await who.get('/chat')).projects.flatMap(p => p.channels).find(x => x.id === cid);
const user = async (name, o) => { id[name] = await t.addUser(name, o); c[name] = await t.signIn(name); };

async function listen(who) {
  const res = await fetch(t.base + '/me/live', { headers: { cookie: who.cookie() } }), got = [], dec = new TextDecoder();
  (async () => { for await (const b of res.body) got.push(dec.decode(b)); })().catch(() => {});
  open.push(res);
  return { all: () => got.join(''), take: async () => { await new Promise(r => setTimeout(r, 60)); return [...got.splice(0).join('').matchAll(/event: (\w+)\ndata: (.*)\n/g)].map(m => [m[1], JSON.parse(m[2])]); } };
}

before(async () => {
  t = await start();
  live = await import('../src/services/live.js');
  await user('root', { admin: true }); admin = c.root;
  for (const u of ['mgr', 'ali', 'sami', 'obs', 'cust', 'out', 'late']) await user(u);
  A = await project('AA', { mgr: 'manager', ali: 'member', sami: 'member', obs: 'observer', cust: 'client' });
  B = await project('BB', { out: 'manager' });
});
after(() => { live.closeStreams(); return t.stop(); });

test('every project has a general channel; who has chat.use reads and writes, a client and an outsider do not', async () => {
  const list = ok(await c.ali.get(A.url + '/channels')).projects;
  assert.deepEqual(list.map(p => [p.code, p.manage, p.channels.map(x => x.is_general)]), [['AA', false, [true]]]);
  const m = await say(c.ali, A.ch, ' hello \u202E');
  assert.deepEqual([m.text, m.full_name, m.username, m.reply, m.deleted, m.edited_at], ['hello', 'ali name', 'ali', null, false, null]);
  for (const who of ['root', 'mgr', 'sami', 'obs']) { await say(c[who], A.ch, 'from ' + who); assert.equal((await texts(c[who], A.ch))[0], 'hello'); }
  const routes = [['GET', '/channels'], ['GET', '/channels/people'], ['POST', '/channels', { name: 'x' }], ['PATCH', `/channels/${A.general}`, { name: 'x' }], ['POST', `/channels/${A.general}/archive`, {}], ['POST', `/channels/${A.general}/restore`, {}],
    ['GET', `/channels/${A.general}/messages`], ['GET', `/channels/${A.general}/messages/${m.id}`], ['POST', `/channels/${A.general}/messages`, { text: 'x' }], ['PATCH', `/channels/${A.general}/messages/${m.id}`, { text: 'x' }],
    ['DELETE', `/channels/${A.general}/messages/${m.id}`], ['POST', `/channels/${A.general}/read`, { last_id: 1 }], ['PUT', `/channels/${A.general}/mute`, { muted: true }]];
  for (const [method, path, body] of routes) {
    await err(c.cust.call(method, A.url + path, body), 403, 'forbidden');
    await err(c.out.call(method, A.url + path, body), 404, 'project_not_found');
    // the ids of this project inside another one
    if (path.includes(A.general)) await err(c.out.call(method, B.url + path, body), 404, 'channel_not_found');
  }
  // a message of another project through one's own channel
  for (const [method, body] of [['GET'], ['PATCH', { text: 'x' }], ['DELETE']]) await err(c.out.call(method, `${B.ch}/messages/${m.id}`, body), 404, 'message_not_found');
  await err(c.out.get(`${B.ch}/messages?around=${m.id}`), 404, 'message_not_found');
  await err(c.out.post(B.ch + '/messages', { text: 'x', reply_to: m.id }), 404, 'message_not_found');
  assert.deepEqual([ok(await c.cust.get('/chat')), await badge(c.cust)], [{ projects: [], threads: [], groups: [], may: { groups: false, direct: false } }, 0]);
  assert.equal((await t.client().get('/chat')).status, 401);
  assert.deepEqual(ok(await c.obs.get(A.url + '/channels/people')).people.map(p => p.username).sort(), ['ali', 'mgr', 'obs', 'root', 'sami']);
  assert.deepEqual(Object.keys(ok(await c.obs.get(A.url + '/channels/people')).people[0]).sort(), ['full_name', 'username']);
  assert.ok(!JSON.stringify(ok(await c.out.get('/chat'))).includes('AA'));
});

test('losing the permission, becoming a client, leaving and a disabled account all close the channel at once', async () => {
  const P = await project('PP', { ali: 'member', sami: 'member' });
  await say(c.ali, P.ch, 'x');
  assert.equal((await channel(c.sami, P.general)).unread, 1);
  ok(await admin.patch('/permissions', { 'member:chat.use': false, 'member:chat.post': false }));
  await err(c.sami.get(P.ch + '/messages'), 403, 'forbidden');
  assert.equal(await channel(c.sami, P.general), undefined);
  assert.ok(!(await contacts(c.sami)).includes('ali'));
  ok(await admin.post('/permissions/restore-defaults'));
  assert.equal((await channel(c.sami, P.general)).unread, 1);
  ok(await admin.patch(`${P.url}/members/${id.sami}`, { role: 'client' }));
  await err(c.sami.get(P.ch + '/messages'), 403, 'forbidden');
  await P.drop('sami');
  await err(c.sami.get(P.ch + '/messages'), 404, 'project_not_found');
  assert.equal(await channel(c.sami, P.general), undefined);
  await user('gone'); await P.add('gone', 'member');
  ok(await admin.patch('/users/' + id.gone, { is_active: false }));
  assert.equal((await c.gone.get(P.ch + '/messages')).status, 401);
  assert.ok(!ok(await c.ali.get(P.url + '/channels/people')).people.some(p => p.username === 'gone'));
});

test('channels: project.manage makes, renames, archives and restores them, audited; the general one stays', async () => {
  for (const who of ['ali', 'obs']) await err(c[who].post(A.url + '/channels', { name: 'x' }), 403, 'forbidden');
  const x = ok(await c.mgr.post(A.url + '/channels', { name: '  Design \n team ' }), 201), url = `${A.url}/channels/${x.id}`;
  assert.equal(x.name, 'Design team');
  await err(c.mgr.post(A.url + '/channels', { name: 'design TEAM' }), 409, 'channel_name_taken');
  for (const name of ['General', 'عام']) await err(c.mgr.post(A.url + '/channels', { name }), 409, 'channel_name_taken');
  await err(c.mgr.post(A.url + '/channels', { name: 'x'.repeat(81) }), 400, 'field_too_long');
  await err(c.mgr.post(A.url + '/channels', { name: ' ' }), 400, 'field_required');
  const r = await Promise.all([1, 2, 3, 4].map(() => c.mgr.post(A.url + '/channels', { name: 'race' })));
  assert.deepEqual(r.map(z => z.status).sort(), [201, 409, 409, 409]);
  assert.ok(r.filter(z => z.status === 409).every(z => z.data.error === 'channel_name_taken'));

  await say(c.ali, url, 'kept');
  ok(await c.mgr.patch(url, { name: 'Design' }));
  ok(await c.mgr.patch(url, { name: 'Design' }));                       // no change, no row
  ok(await c.mgr.post(url + '/archive'));
  await err(c.mgr.post(url + '/archive'), 409, 'already_archived');
  await err(c.mgr.patch(url, { name: 'y' }), 409, 'channel_archived');
  const page = ok(await c.ali.get(url + '/messages'));
  assert.deepEqual([page.messages[0].text, page.conversation.closed], ['kept', 'channel_archived']);
  const own = page.messages[0].id;
  for (const q of [c.ali.post(url + '/messages', { text: 'x' }), c.ali.patch(`${url}/messages/${own}`, { text: 'x' }), c.mgr.del(`${url}/messages/${own}`)]) await err(q, 409, 'channel_archived');
  const other = ok(await c.mgr.post(A.url + '/channels', { name: 'design' }), 201);         // the name is free again
  await err(c.mgr.post(url + '/restore'), 409, 'channel_name_taken');
  ok(await c.mgr.patch(`${A.url}/channels/${other.id}`, { name: 'other' }));
  ok(await c.mgr.post(url + '/restore'));
  await err(c.mgr.post(url + '/restore'), 409, 'not_archived');
  await say(c.ali, url, 'again');
  for (const [m, p, b] of [['PATCH', '', { name: 'y' }], ['POST', '/archive', {}]]) await err(admin.call(m, A.ch + p, b), 409, 'channel_general');
  assert.deepEqual((await db(`SELECT action, label, old_value, new_value FROM audit_log WHERE entity = 'channel' AND entity_id = $1 ORDER BY seq`, [x.id])).map(Object.values), [
    ['create', 'Design team', null, null], ['update', 'Design', { name: 'Design team' }, { name: 'Design' }], ['archive', 'Design', null, null], ['restore', 'Design', null, null]]);
});

test('an archived project: channels and direct threads are read, not written', async () => {
  const P = await project('ZZ', { late: 'member', out: 'member' }), m = await say(c.late, P.ch, 'before'), d = await thread(c.late, 'out');
  await say(c.late, d, 'dm');
  ok(await admin.patch(P.url, { status: 'archived' }));
  assert.deepEqual(await texts(c.out, P.ch), ['before']);
  assert.deepEqual(await texts(c.out, d), ['dm']);
  for (const [method, path, body] of [['POST', '/messages', { text: 'x' }], ['PATCH', `/messages/${m.id}`, { text: 'x' }], ['DELETE', `/messages/${m.id}`]]) await err(c.late.call(method, P.ch + path, body), 409, 'project_archived');
  await err(admin.post(P.url + '/channels', { name: 'x' }), 409, 'project_archived');
  await err(c.late.post(d + '/messages', { text: 'x' }), 409, 'direct_no_project');
  assert.equal(ok(await c.late.get(d + '/messages')).conversation.closed, 'direct_no_project');
  assert.deepEqual([(await channel(c.out, P.general)).unread, await badge(c.out)], [0, 1]);         // only the direct message
  await read(c.out, P.ch, m.id);                                       // one's own mark is no change of the project
  await read(c.out, d, 2147483647);
});

test('direct messages: whom one may write to, and that the list shows nobody else', async () => {
  // root is an administrator: open to everybody who takes part in conversations, which a client does not
  assert.deepEqual((await contacts(c.ali)).sort(), ['mgr', 'obs', 'root', 'sami']);
  assert.deepEqual(await contacts(c.cust), []);
  assert.ok(!(await contacts(admin)).includes('cust'));
  assert.deepEqual([ok(await c.cust.get('/chat/unread')), ok(await c.ali.get('/chat/unread')).open], [{ unread: 0, open: false }, true]);
  await err(c.cust.post('/chat/threads', { user_id: id.root }), 404, 'user_not_found');
  await err(admin.post('/chat/threads', { user_id: id.cust }), 404, 'user_not_found');
  assert.deepEqual(ok(await c.ali.get('/chat/people?q=SAM')).people, [{ id: id.sami, username: 'sami', full_name: 'sami name', about: '' }]);
  for (const q of ['out', 'cust', '%', '_']) assert.deepEqual(ok(await c.ali.get('/chat/people?q=' + encodeURIComponent(q))).people, []);
  const none = await c.ali.post('/chat/threads', { user_id: 999999 });
  for (const who of ['out', 'cust', 'gone', 'ali']) assert.deepEqual((({ status, data }) => ({ status, data }))(await c.ali.post('/chat/threads', { user_id: id[who] })), { status: none.status, data: none.data });
  assert.deepEqual([none.status, none.data], [404, { error: 'user_not_found' }]);
  assert.ok((await contacts(admin)).includes('late'), 'in no project yet');
  await say(c.obs, await thread(c.obs, 'root'), 'help');
  const rows = await db('SELECT user_a, user_b FROM direct_threads');
  assert.ok(rows.every(r => r.user_a < r.user_b));
});

test('two people start the same thread at the same moment: one thread', async () => {
  const r = await Promise.all(Array.from({ length: 12 }, (_, i) => c[i % 2 ? 'ali' : 'obs'].post('/chat/threads', { user_id: id[i % 2 ? 'obs' : 'ali'] })));
  assert.deepEqual([new Set(r.map(x => ok(x).id)).size, (await db('SELECT count(*)::int AS n FROM direct_threads WHERE user_a = $1 AND user_b = $2', [id.ali, id.obs]))[0].n], [1, 1]);
  assert.ok(!ok(await c.obs.get('/chat')).threads.some(x => x.username === 'ali'), 'an empty thread is not listed');
});

test('a direct thread is closed to everyone else, administrators included, and its text is nowhere else', async () => {
  const d = await thread(c.ali, 'sami'), SECRET = 'zebra-7431', m = await say(c.ali, d, SECRET), reply = await say(c.sami, d, 'yes ' + SECRET, { reply_to: m.id });
  assert.deepEqual(reply.reply, { id: m.id, full_name: 'ali name', text: SECRET, deleted: false });
  const missing = '/chat/threads/999999';
  for (const who of ['root', 'mgr', 'obs', 'cust', 'out']) {
    for (const [method, path, body] of [['GET', '/messages'], ['GET', `/messages/${m.id}`], ['GET', `/messages?around=${m.id}`], ['POST', '/messages', { text: 'x' }], ['PATCH', `/messages/${m.id}`, { text: 'x' }], ['DELETE', `/messages/${m.id}`],
      ['POST', '/read', { last_id: 5 }], ['PUT', '/mute', { muted: true }]]) {
      const [a, b] = [await c[who].call(method, d + path, body), await c[who].call(method, missing + path, body)];
      assert.deepEqual([a.status, a.data], [404, { error: 'thread_not_found' }], `${who} ${method} ${path}`);
      assert.deepEqual(a.data, b.data);
    }
    // its messages through a channel or a thread of one's own
    if (who !== 'out' && who !== 'cust') {
      await err(c[who].get(`${A.ch}/messages/${m.id}`), 404, 'message_not_found');
      await err(c[who].post(A.ch + '/messages', { text: 'x', reply_to: m.id }), 404, 'message_not_found');
      await err(c[who].del(`${A.ch}/messages/${m.id}`), 404, 'message_not_found');
    }
    assert.ok(!JSON.stringify(ok(await c[who].get('/chat'))).includes(SECRET));
  }
  await err(c.root.get(`${await thread(c.root, 'ali')}/messages/${m.id}`), 404, 'message_not_found');
  await err(c.sami.patch(`${d}/messages/${m.id}`, { text: 'forged' }), 403, 'forbidden');
  await err(c.sami.del(`${d}/messages/${m.id}`), 403, 'forbidden');
  ok(await c.ali.patch(`${d}/messages/${m.id}`, { text: SECRET + '!' }));
  assert.equal((await c.ali.post(d + '/messages', { text: SECRET + '\0' })).status, 400);
  // nothing of it in the logs or the notifications
  for (const table of ['audit_log', 'auth_log', 'notifications']) assert.equal((await db(`SELECT count(*)::int AS n FROM ${table} x WHERE x::text LIKE '%' || $1 || '%'`, [SECRET]))[0].n, 0, table);
  assert.equal((await db(`SELECT count(*)::int AS n FROM audit_log WHERE entity IN ('message', 'thread')`))[0].n, 0);
  assert.ok(!JSON.stringify((await admin.get('/audit')).data).includes(SECRET));
  ok(await c.ali.del(`${d}/messages/${m.id}`));
  assert.equal((await db('SELECT text FROM messages WHERE id = $1', [m.id]))[0].text, '');
});

test('writing in a direct thread needs a shared project and two active people; reading does not', async () => {
  await user('pat'); await user('kim');
  const P = await project('DD', { pat: 'member', kim: 'member' }), d = await thread(c.pat, 'kim'), m = await say(c.pat, d, 'one');
  const closed = async code => {
    for (const [method, path, body] of [['POST', '/messages', { text: 'x' }], ['PATCH', `/messages/${m.id}`, { text: 'x' }], ['DELETE', `/messages/${m.id}`]]) await err(c.pat.call(method, d + path, body), 409, code);
    assert.deepEqual([await texts(c.pat, d), ok(await c.pat.get(d + '/messages')).conversation.closed], [['one'], code]);
    assert.equal('/chat/threads/' + ok(await c.pat.post('/chat/threads', { user_id: id.kim })).id, d);
  };
  await P.drop('kim');
  await closed('direct_no_project');
  assert.deepEqual(await texts(c.kim, d), ['one']);
  assert.ok(!(await contacts(c.pat)).includes('kim'));
  await P.add('kim', 'client');
  await closed('direct_no_project');
  ok(await admin.patch(`${P.url}/members/${id.kim}`, { role: 'observer' }));
  await say(c.kim, d, 'two'); await say(c.pat, d, 'three');
  await db('DELETE FROM messages WHERE thread_id = $1 AND id > $2', [d.split('/').pop(), m.id]);
  ok(await admin.patch('/permissions', { 'observer:chat.use': false, 'observer:chat.post': false }));
  await closed('direct_no_project');
  ok(await admin.post('/permissions/restore-defaults'));
  ok(await admin.patch('/users/' + id.kim, { is_active: false }));
  await closed('direct_inactive');
});

test('unread: others\' messages after the mark; the mark never goes back; mute leaves the badge alone', async () => {
  await user('u1'); await user('u2');
  const P = await project('UU', { u1: 'member', u2: 'member' }), x = ok(await admin.post(P.url + '/channels', { name: 'two' }), 201), two = `${P.url}/channels/${x.id}`;
  const m = []; for (let i = 0; i < 5; i++) m.push(await say(c.u1, P.ch, 'm' + i));
  await say(c.u1, two, 'x');
  const d = await thread(c.u1, 'u2'); await say(c.u1, d, 'dm');
  assert.deepEqual([await badge(c.u1), await badge(c.u2)], [0, 7]);
  assert.equal(ok(await c.u2.get(P.ch + '/messages')).conversation.first_unread, m[0].id);
  // two tabs: the later mark stays, whatever comes in which order
  await Promise.all([3, 1, 2, 0].map(i => read(c.u2, P.ch, m[i].id)));
  await read(c.u2, P.ch, m[0].id);
  assert.deepEqual([(await channel(c.u2, P.general)).unread, ok(await c.u2.get(P.ch + '/messages')).conversation.first_unread], [1, m[4].id]);
  ok(await c.u1.del(`${P.ch}/messages/${m[4].id}`));
  assert.equal((await channel(c.u2, P.general)).unread, 0);
  // not past the end: what comes later is unread
  await read(c.u2, P.ch, 2147483647);
  await say(c.u1, P.ch, 'later');
  assert.deepEqual([(await channel(c.u2, P.general)).unread, await badge(c.u2)], [1, 3]);
  ok(await c.u2.put(two + '/mute', { muted: true })); ok(await c.u2.put(d + '/mute', { muted: true }));
  assert.deepEqual([await badge(c.u2), (await channel(c.u2, x.id)).unread, (await channel(c.u2, x.id)).muted], [1, 1, true]);
  assert.deepEqual(ok(await c.u2.get('/chat')).threads.map(z => [z.full_name, z.username, z.unread, z.muted]), [['u1 name', 'u1', 1, true]]);
  ok(await c.u2.put(d + '/mute', { muted: false }));
  assert.equal(await badge(c.u2), 2);
  await db(`INSERT INTO messages(project_id, channel_id, user_id, text) SELECT $1, $2, $3, 'n' FROM generate_series(1, 150)`, [P.id, P.general, id.u1]);
  assert.equal((await channel(c.u2, P.general)).unread, 100);
});

test('whoever joins later reads the history but has nothing unread; an administrator outside the project starts at the first look', async () => {
  const P = await project('JJ', { ali: 'member' });
  await say(c.ali, P.ch, 'old 1'); const old = await say(c.ali, P.ch, 'old 2');
  await user('joe'); await P.add('joe', 'observer');
  assert.deepEqual([await texts(c.joe, P.ch), await badge(c.joe), ok(await c.joe.get(P.ch + '/messages')).conversation.first_unread], [['old 1', 'old 2'], 0, null]);
  const m = await say(c.ali, P.ch, 'new');
  assert.deepEqual([await badge(c.joe), ok(await c.joe.get(P.ch + '/messages')).conversation.first_unread], [1, m.id]);
  // out, and back in again: what was said meanwhile is history too
  await P.drop('joe'); await say(c.ali, P.ch, 'meanwhile'); await P.add('joe', 'member');
  assert.equal(await badge(c.joe), 0);
  await say(c.ali, P.ch, 'back');
  assert.equal(await badge(c.joe), 1);

  const seen = async () => (await channel(admin, P.general)).unread;
  assert.equal(await seen(), 0);
  ok(await admin.put(P.ch + '/mute', { muted: true })); ok(await admin.put(P.ch + '/mute', { muted: false }));
  assert.equal(await seen(), 0);
  await say(c.ali, P.ch, 'x');
  assert.equal(await seen(), 1);
  assert.ok(old.id < m.id);
});

test('pages: newest, older, after, around', async () => {
  const P = await project('GG', { ali: 'member' });
  await db(`INSERT INTO messages(project_id, channel_id, user_id, text) SELECT $1, $2, $3, 'n' || g FROM generate_series(1, 260) g`, [P.id, P.general, id.ali]);
  const get = async q => { const r = ok(await c.ali.get(P.ch + '/messages' + q)); return { ids: r.messages.map(m => m.id), a: r.messages[0]?.text, z: r.messages.at(-1)?.text, n: r.messages.length, older: r.older, newer: r.newer }; };
  const see = ({ a, z, n, older, newer }) => [a, z, n, older, newer];
  const p1 = await get(''), p2 = await get('?before=' + p1.ids[0]);
  assert.deepEqual([see(p1), see(p2)], [['n211', 'n260', 50, true, false], ['n161', 'n210', 50, true, false]]);
  assert.deepEqual(see(await get('?after=0')), ['n1', 'n200', 200, false, true]);
  assert.deepEqual(see(await get('?after=' + p1.ids[40])), ['n252', 'n260', 9, false, false]);
  assert.deepEqual(see(await get('?around=' + p2.ids[0])), ['n137', 'n186', 50, true, true]);
  assert.deepEqual(see(await get('?before=' + (p1.ids[0] - 209))), ['n1', 'n1', 1, false, false]);
  for (const q of ['?before=x', '?before=0', '?around=-1', '?after=99999999999', '?before=1&before=2']) await err(c.ali.get(P.ch + '/messages' + q), 400, 'invalid_field');
});

test('quote, edit and delete; a manager deletes others\' messages, audited without the text', async () => {
  const m = await say(c.ali, A.ch, 'plan-9921'), q = await say(c.sami, A.ch, 'agreed', { reply_to: m.id });
  await err(c.sami.post(A.ch + '/messages', { text: 'x', reply_to: 99999999 }), 404, 'message_not_found');
  await err(c.sami.post(A.ch + '/messages', { text: 'x'.repeat(4001) }), 400, 'field_too_long');
  assert.equal((await say(c.sami, A.ch, 'x'.repeat(4000))).text.length, 4000);
  for (const text of ['', '  \n']) await err(c.sami.post(A.ch + '/messages', { text }), 400, 'field_required');
  const e = ok(await c.ali.patch(`${A.ch}/messages/${m.id}`, { text: 'plan-9922' }));
  assert.ok(e.edited_at);
  assert.equal(ok(await c.ali.patch(`${A.ch}/messages/${m.id}`, { text: 'plan-9922' })).edited_at, e.edited_at);
  assert.equal(ok(await c.obs.get(`${A.ch}/messages/${q.id}`)).reply.text, 'plan-9922');
  // others' messages: a manager deletes and does not edit
  for (const who of ['sami', 'mgr', 'root']) assert.equal((await err(c[who].patch(`${A.ch}/messages/${m.id}`, { text: 'x' }), 403, 'forbidden')).reason, 'not_author');
  await err(c.sami.del(`${A.ch}/messages/${m.id}`), 403, 'forbidden');
  const rows = () => db(`SELECT username, action, entity_id, label, old_value, new_value FROM audit_log WHERE entity = 'message' ORDER BY seq`), n = (await rows()).length;
  const gone = ok(await c.mgr.del(`${A.ch}/messages/${m.id}`));
  assert.deepEqual([gone.text, gone.deleted], ['', true]);
  ok(await c.mgr.del(`${A.ch}/messages/${m.id}`));                      // again: nothing more happens
  await err(c.ali.patch(`${A.ch}/messages/${m.id}`, { text: 'back' }), 409, 'message_deleted');
  assert.deepEqual(ok(await c.obs.get(`${A.ch}/messages/${q.id}`)).reply, { id: m.id, full_name: 'ali name', text: '', deleted: true });
  assert.deepEqual((await rows()).slice(n), [{ username: 'mgr', action: 'remove', entity_id: m.id, label: 'عام', old_value: { author: 'ali name' }, new_value: null }]);
  ok(await c.sami.del(`${A.ch}/messages/${q.id}`));                      // one's own: not in the trail
  assert.equal((await rows()).length, n + 1);
  assert.equal((await db(`SELECT count(*)::int AS n FROM audit_log a WHERE a::text LIKE '%plan-99%'`))[0].n, 0);
  assert.equal(ok(await admin.get('/audit/verify')).ok, true);
});

test('mentions: only people who read the channel, once each, and gone with the message while unread', async () => {
  const of = mid => db(`SELECT u.username, n.project_id, n.actor_id FROM notifications n JOIN users u ON u.id = n.user_id WHERE kind = 'chat_mention' AND entity_id = $1 ORDER BY 1`, [mid]);
  const names = async mid => (await of(mid)).map(r => r.username);
  const m = await say(c.ali, A.ch, 'see @sami @Sami, @ali @cust @out @gone @nobody');
  assert.deepEqual(await of(m.id), [{ username: 'sami', project_id: A.id, actor_id: id.ali }]);
  const edit = text => c.ali.patch(`${A.ch}/messages/${m.id}`, { text }).then(ok);
  await edit('see @sami and @mgr');
  assert.deepEqual(await names(m.id), ['mgr', 'sami']);
  await edit('nobody'); await edit('@sami @mgr @obs');
  assert.deepEqual(await names(m.id), ['mgr', 'obs', 'sami']);
  await db(`UPDATE notifications SET read_at = now() WHERE entity_id = $1 AND user_id = $2 AND kind = 'chat_mention'`, [m.id, id.obs]);
  ok(await c.ali.del(`${A.ch}/messages/${m.id}`));
  assert.deepEqual(await names(m.id), ['obs']);
  const d = await say(c.ali, await thread(c.ali, 'sami'), '@sami');
  assert.deepEqual(await names(d.id), []);
});

test('signals: after a new, edited or deleted message, to those who may read it and nobody else, without content', async () => {
  const P = await project('SS', { ali: 'member', sami: 'observer', cust: 'client' }), s = {};
  for (const who of ['ali', 'sami', 'root', 'cust', 'out', 'mgr']) s[who] = await listen(c[who]);
  const got = async () => Object.fromEntries((await Promise.all(Object.entries(s).map(async ([k, x]) => [k, await x.take()]))).filter(([, v]) => v.length));
  const sig = { channel_id: P.general }, all = x => ({ ali: [x], sami: [x], root: [x] });
  const m = await say(c.ali, P.ch, 'kestrel @sami');
  assert.deepEqual(await got(), { ...all(['chat', sig]), sami: [['chat', sig], ['notifications', {}]] });
  ok(await c.ali.patch(`${P.ch}/messages/${m.id}`, { text: 'kestrel 2 @sami' }));
  assert.deepEqual(await got(), all(['chat', { ...sig, message_id: m.id }]));
  ok(await c.ali.patch(`${P.ch}/messages/${m.id}`, { text: 'kestrel 2 @sami' }));
  assert.deepEqual(await got(), {});
  ok(await admin.del(`${P.ch}/messages/${m.id}`));
  assert.deepEqual(await got(), { ...all(['chat', { ...sig, message_id: m.id }]), sami: [['chat', { ...sig, message_id: m.id }], ['notifications', {}]] });
  await err(c.cust.post(P.ch + '/messages', { text: 'x' }), 403, 'forbidden');
  await err(c.ali.post(P.ch + '/messages', { text: 'x', reply_to: 99999999 }), 404, 'message_not_found');
  assert.deepEqual(await got(), {});
  await read(c.sami, P.ch, m.id); await read(c.sami, P.ch, m.id);
  assert.deepEqual(await got(), { sami: [['chat', { ...sig, last_id: m.id }]] });
  const d = await thread(c.ali, 'mgr');
  assert.deepEqual(await got(), {});
  await say(c.ali, d, 'kestrel');
  const ds = ['chat', { thread_id: Number(d.split('/').pop()) }];
  assert.deepEqual(await got(), { ali: [ds], mgr: [ds] });
  await P.drop('sami');
  await say(c.ali, P.ch, 'kestrel');
  assert.deepEqual(await got(), { ali: [['chat', sig]], root: [['chat', sig]] });
  assert.ok(!Object.values(s).some(x => x.all().includes('kestrel')));
});

test('many at once: ids become visible in their order, so "after" never passes over a message', async () => {
  const P = await project('OO', { ali: 'member', sami: 'member', mgr: 'manager' }), seen = [];
  let running = true;
  const reader = (async () => { while (running) { const r = ok(await c.mgr.get(`${P.ch}/messages?after=${seen.at(-1) ?? 0}`)); seen.push(...r.messages.map(m => m.id)); } })();
  await Promise.all(Array.from({ length: 80 }, (_, i) => say(c[i % 2 ? 'ali' : 'sami'], P.ch, 'n' + i + (i % 5 ? '' : ' @mgr'))));
  await new Promise(r => setTimeout(r, 50)); running = false; await reader;
  assert.deepEqual(seen, (await db('SELECT id FROM messages WHERE channel_id = $1 ORDER BY id', [P.general])).map(r => r.id));
  // archiving while people write: whatever was answered with 201 is there, the rest was refused
  const x = ok(await c.mgr.post(P.url + '/channels', { name: 'end' }), 201), url = `${P.url}/channels/${x.id}`;
  const r = await Promise.all([...Array.from({ length: 20 }, () => c.ali.post(url + '/messages', { text: 'x' })), c.mgr.post(url + '/archive')]);
  assert.equal(ok(r.pop()).name, 'end');
  assert.ok(r.every(z => z.status === 201 || z.data.error === 'channel_archived'));
  assert.equal((await texts(c.ali, url)).length, r.filter(z => z.status === 201).length);
});

test('every query on channels and messages names the project, and every reason has a text', () => {
  const src = fs.readFileSync(new URL('../src/services/chat.js', import.meta.url), 'utf8');
  for (const s of [...src.matchAll(/'((?:SELECT|INSERT|UPDATE|DELETE)[^']*)'/g)].map(m => m[1]).filter(s => /\b(FROM|INTO|UPDATE) (channels|messages)\b/.test(s))) assert.match(s, /project_id/);
  for (const m of [ar, en]) for (const k of ['channel_archived', 'direct_no_project', 'direct_inactive', 'channel_general', 'channel_name_taken', 'channel_not_found', 'thread_not_found', 'message_not_found', 'message_deleted', 'not_author']) assert.ok(m['err_' + k], k);
});
