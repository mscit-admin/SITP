// Groups, and what administrators decide about conversations.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { start } from './helper.js';

let t, admin, A, B, live;
const id = {}, c = {};
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const err = async (r, status, code) => { r = await r; assert.deepEqual([r.status, r.data.reason ?? r.data.error], [status, code], JSON.stringify(r.data)); };
const db = (sql, p) => t.pool.query(sql, p).then(r => r.rows);
const say = async (who, conv, text) => ok(await who.post(conv + '/messages', { text }), 201);
const texts = async (who, conv) => ok(await who.get(conv + '/messages')).messages.map(m => m.text);
const set = async s => ok(await admin.patch('/chat-admin/settings', s));
const rule = async (who, r) => ok(await admin.patch('/chat-admin/users/' + id[who], r));
const badge = async who => ok(await who.get('/chat/unread'));
const news = async who => ok(await who.get('/me/notifications')).rows.map(n => n.kind);
const group = async (who, name, members = []) => { const g = ok(await who.post('/chat/groups', { name, members: members.map(m => id[m]) }), 201).id; return { id: g, url: '/chat/groups/' + g }; };
const closed = async (who, conv) => ok(await who.get(conv + '/messages')).conversation.closed;

async function project(code, people) {
  const p = ok(await admin.post('/projects', { code, name_ar: code, name_en: code }), 201), url = '/projects/' + p.id;
  for (const [who, role] of Object.entries(people)) ok(await admin.post(url + '/members', { user_id: id[who], role }), 201);
  const general = (await db('SELECT id FROM channels WHERE project_id = $1', [p.id]))[0].id;
  return { id: p.id, url, general, ch: `${url}/channels/${general}` };
}
before(async () => {
  t = await start();
  live = await import('../src/services/live.js');
  id.root = await t.addUser('root', { admin: true }); id.root2 = await t.addUser('root2', { admin: true });
  admin = await t.signIn('root'); c.root2 = await t.signIn('root2');
  for (const u of ['mgr', 'ali', 'sami', 'obs', 'cust', 'out']) { id[u] = await t.addUser(u); c[u] = await t.signIn(u); }
  A = await project('AA', { mgr: 'manager', ali: 'member', sami: 'member', obs: 'observer', cust: 'client' });
  B = await project('BB', { out: 'manager' });
});
beforeEach(async () => { await set({ enabled: true, direct: true, groups_by: 'managers', change_minutes: 0 }); ok(await admin.post('/permissions/restore-defaults')); await db('DELETE FROM chat_users'); });
after(() => { live.closeStreams(); return t.stop(); });

test('the administration of conversations is closed to everyone else', async () => {
  for (const [m, p, b] of [['GET', '/settings'], ['PATCH', '/settings', { enabled: false }], ['GET', '/users'], ['PATCH', '/users/' + id.ali, { access: 'blocked' }], ['GET', '/channels'], ['GET', '/groups'], ['POST', '/groups', { name: 'x' }], ['GET', '/people']]) {
    assert.equal((await c.mgr.call(m, '/chat-admin' + p, b)).status, 403, m + p);
  }
  for (const bad of [{ enabled: 1 }, { groups_by: 'x' }, { change_minutes: -1 }, { change_minutes: 99999 }, {}]) assert.equal((await admin.patch('/chat-admin/settings', bad)).status, 400);
});

test('turned off: closed to everyone at once, the administration still works, and nothing is lost', async () => {
  await say(c.ali, A.ch, 'before @sami');
  assert.ok((await news(c.sami)).includes('chat_mention'));
  await set({ enabled: false });
  for (const who of [c.ali, admin]) {
    await err(who.get('/chat'), 403, 'chat_off');
    assert.equal((await who.get(A.ch + '/messages')).status, 403);
    assert.deepEqual(await badge(who), { unread: 0, open: false });
  }
  assert.ok(!ok(await c.ali.get(A.url)).permissions.includes('chat.use'));
  assert.ok(!(await news(c.sami)).includes('chat_mention'));
  assert.equal((await admin.get('/chat-admin/channels')).status, 200);
  const g = ok(await admin.post('/chat-admin/groups', { name: 'while off', owner: id.ali }), 201);
  await set({ enabled: true });
  assert.equal((await texts(c.ali, A.ch)).at(-1), 'before @sami');
  assert.equal(ok(await c.ali.get('/chat')).groups.find(x => x.id === g.id).manage, true);
  assert.deepEqual((await admin.get('/audit')).data.rows[0].new_value, { enabled: true });
});

test('one person: read only, blocked, without direct messages; an administrator cannot be limited', async () => {
  const thread = '/chat/threads/' + ok(await c.ali.post('/chat/threads', { user_id: id.sami })).id;
  await rule('ali', { access: 'read' });
  assert.equal(await closed(c.ali, A.ch), 'chat_read_only');
  await err(c.ali.post(A.ch + '/messages', { text: 'x' }), 409, 'chat_read_only');
  await err(c.ali.post(thread + '/messages', { text: 'x' }), 409, 'chat_read_only');
  assert.equal(await closed(c.sami, thread), null);
  await say(c.sami, thread, 'you can read this');
  assert.equal((await texts(c.ali, thread)).at(-1), 'you can read this');

  await rule('ali', { access: 'blocked' });
  await err(c.ali.get('/chat'), 403, 'chat_closed');
  assert.equal((await c.ali.get(A.ch + '/messages')).status, 403);
  assert.deepEqual(await badge(c.ali), { unread: 0, open: false });
  assert.ok(!ok(await c.mgr.get(A.url + '/channels/people')).people.some(p => p.username === 'ali'));
  assert.ok(!ok(await c.sami.get('/chat/people')).people.some(p => p.username === 'ali'));
  const before = (await db(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1`, [id.ali]))[0].n;
  await say(c.sami, A.ch, '@ali hello');
  assert.equal((await db(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1`, [id.ali]))[0].n, before);
  assert.equal(ok(await c.ali.get(A.url + '/tasks')).total, 0, 'the project itself stays open');

  await rule('ali', { access: 'normal', direct: false });
  assert.equal(await closed(c.ali, thread), 'direct_off'); assert.equal(await closed(c.sami, thread), 'direct_off');
  await say(c.ali, A.ch, 'channels go on');
  assert.deepEqual(ok(await c.ali.get('/chat/people')).people, []);
  assert.equal(ok(await c.ali.get('/chat')).may.direct, false);
  await err(admin.patch('/chat-admin/users/' + id.root2, { access: 'blocked' }), 409, 'chat_admin_free');
  const row = (await admin.get('/audit')).data.rows[0];
  assert.deepEqual([row.entity, row.label, row.new_value], ['chat_user', 'ali', { chat_access: 'normal', chat_direct: false }]);
  const u = ok(await admin.get('/chat-admin/users')).users;
  assert.deepEqual(['ali', 'cust', 'sami'].map(n => { const x = u.find(z => z.username === n); return [x.access, x.direct, x.takes_part]; }), [['normal', false, true], ['normal', true, false], ['normal', true, true]]);
});

test('direct messages off for all; the time to change a message; who writes in channels', async () => {
  const thread = '/chat/threads/' + ok(await c.ali.post('/chat/threads', { user_id: id.sami })).id;
  await set({ direct: false });
  assert.equal(await closed(c.ali, thread), 'direct_off');
  assert.equal(ok(await c.ali.get('/chat')).may.direct, false);
  await err(c.mgr.post('/chat/threads', { user_id: id.sami }), 404, 'user_not_found');
  await set({ direct: true, change_minutes: 10 });
  const m = await say(c.ali, A.ch, 'fresh');
  ok(await c.ali.patch(`${A.ch}/messages/${m.id}`, { text: 'fresh 2' }));
  await db(`UPDATE messages SET created_at = now() - interval '11 minutes' WHERE id = $1`, [m.id]);
  await err(c.ali.patch(`${A.ch}/messages/${m.id}`, { text: 'late' }), 409, 'message_too_old');
  await err(c.ali.del(`${A.ch}/messages/${m.id}`), 409, 'message_too_old');
  ok(await c.mgr.del(`${A.ch}/messages/${m.id}`));

  ok(await admin.patch('/permissions', { 'observer:chat.post': false }));
  assert.equal(await closed(c.obs, A.ch), 'chat_read_only');
  assert.equal((await admin.patch('/permissions', { 'observer:chat.use': false, 'observer:chat.post': true })).data.error, 'permission_needs');
  // an announcement channel, the general one included
  assert.equal((await c.ali.patch(A.ch, { post: 'managers' })).status, 403);
  ok(await c.mgr.patch(A.ch, { post: 'managers' }));
  await err(c.mgr.patch(A.ch, { name: 'other' }), 409, 'channel_general');
  assert.equal(await closed(c.ali, A.ch), 'channel_managers_only');
  await say(c.mgr, A.ch, 'announcement');
  ok(await admin.patch('/permissions', { 'member:channels.manage': true }));
  await say(c.ali, A.ch, 'now a channel manager');
  ok(await c.mgr.patch(A.ch, { post: 'all' }));
});

test('groups: who makes them, and only of people one knows', async () => {
  await err(c.ali.post('/chat/groups', { name: 'x' }), 403, 'no_groups');
  await err(c.cust.post('/chat/groups', { name: 'x' }), 403, 'no_groups');
  await set({ groups_by: 'everyone' });
  await err(c.cust.post('/chat/groups', { name: 'x' }), 403, 'no_groups');
  for (const who of ['out', 'cust']) await err(c.ali.post('/chat/groups', { name: 'x', members: [id[who]] }), 404, 'user_not_found');
  assert.equal((await db('SELECT count(*)::int AS n FROM chat_groups WHERE name = $1', ['x']))[0].n, 0);
  assert.equal((await c.ali.post('/chat/groups', { name: 'x', owner: id.sami })).status, 400);
  const g = await group(c.ali, 'فريق', ['sami']);
  await set({ groups_by: 'admins' });
  await err(c.mgr.post('/chat/groups', { name: 'x' }), 403, 'no_groups');
  // an existing group goes on
  await say(c.sami, g.url, 'hello');
  assert.equal(ok(await c.ali.get('/chat')).groups.find(x => x.id === g.id).unread, 1);
});

test('a group is read by its members only: an administrator manages it without reading, and newcomers see what comes after them', async () => {
  const g = await group(c.mgr, 'مغلقة', ['ali']);
  await say(c.ali, g.url, 'secret-words @mgr');
  for (const who of [admin, c.sami, c.out]) {
    await err(who.get(g.url + '/messages'), 404, 'group_not_found');
    await err(who.post(g.url + '/messages', { text: 'x' }), 404, 'group_not_found');
  }
  await err(c.sami.get(g.url), 404, 'group_not_found');
  const seen = JSON.stringify([ok(await admin.get('/chat-admin/groups')), ok(await admin.get('/chat-admin' + g.url.slice(5))), ok(await admin.get(g.url)), ok(await admin.get('/audit')), ok(await admin.get('/chat'))]);
  assert.ok(seen.includes('مغلقة') && !seen.includes('secret-words'));
  assert.deepEqual(ok(await admin.get('/chat-admin/groups')).groups.find(x => x.id === g.id).messages, 1);
  assert.ok((await news(c.mgr)).includes('group_mention'));

  // the administrator joins: everyone sees it, and nothing from before becomes readable, also not through a quote
  ok(await admin.post(`/chat-admin/groups/${g.id}/members`, { user_ids: [id.root, id.sami] }));
  assert.deepEqual(await texts(admin, g.url), []);
  assert.equal((await badge(c.sami)).unread >= 0, true);
  const first = (await c.ali.get(g.url + '/messages')).data.messages[0].id;
  await err(admin.get(`${g.url}/messages/${first}`), 404, 'message_not_found');
  await err(admin.post(g.url + '/messages', { text: 'x', reply_to: first }), 404, 'message_not_found');
  ok(await c.ali.post(g.url + '/messages', { text: 'answer', reply_to: first }), 201);
  assert.equal(ok(await admin.get(g.url + '/messages')).messages[0].reply, null);
  assert.ok(ok(await c.ali.get(g.url)).members.some(m => m.username === 'root'));
});

test('owners: manage, are never missing; leaving, removal and archiving take effect at once', async () => {
  const g = await group(c.mgr, 'إدارة', ['ali', 'sami']), m = u => `${g.url}/members/${id[u]}`;
  for (const r of [c.ali.patch(g.url, { name: 'x' }), c.ali.del(m('sami')), c.ali.patch(m('ali'), { is_owner: true }), c.ali.post(g.url + '/archive')]) await err(r, 403, 'not_group_owner');
  await err(c.mgr.patch(m('mgr'), { is_owner: false }), 409, 'group_last_owner');
  ok(await c.mgr.patch(g.url, { post: 'managers' }));
  assert.equal(await closed(c.ali, g.url), 'group_managers_only');
  ok(await c.mgr.patch(m('ali'), { is_owner: true }));
  await say(c.ali, g.url, 'as an owner');
  ok(await c.ali.del(m('sami')));
  await err(c.sami.get(g.url + '/messages'), 404, 'group_not_found');
  // both owners go: the next member takes over, and the last one closes the group
  ok(await c.mgr.post(g.url + '/members', { user_ids: [id.obs] }));
  ok(await c.mgr.del(m('mgr'))); ok(await c.ali.del(m('ali')));
  assert.equal(ok(await c.obs.get(g.url)).members[0].is_owner, true);
  ok(await c.obs.del(m('obs')));
  assert.equal((await db('SELECT archived_at IS NOT NULL AS a FROM chat_groups WHERE id = $1', [g.id]))[0].a, true);
  await err(admin.post(`/chat-admin/groups/${g.id}/restore`), 409, 'group_empty');
});

test('a member who becomes a client or is blocked loses the group; mentions there hide with it; both leave at once', async () => {
  const g = await group(c.mgr, 'أخرى', ['ali', 'sami']);
  await say(c.mgr, g.url, '@ali');
  const row = ok(await c.ali.get('/me/notifications')).rows[0];
  assert.deepEqual([row.kind, row.group_id, row.group_name, row.project_id], ['group_mention', g.id, 'أخرى', null]);
  ok(await admin.patch(`${A.url}/members/${id.ali}`, { role: 'client' }));
  await err(c.ali.get(g.url + '/messages'), 404, 'group_not_found');
  assert.ok(!(await news(c.ali)).includes('group_mention'));
  assert.equal((await badge(c.ali)).open, false);
  ok(await admin.patch(`${A.url}/members/${id.ali}`, { role: 'member' }));
  assert.ok((await news(c.ali)).includes('group_mention'));
  const r = await Promise.all(['mgr', 'ali'].map(u => c[u].del(`${g.url}/members/${id[u]}`)));
  assert.deepEqual(r.map(x => x.status), [200, 200]);
  assert.equal((await db('SELECT count(*)::int AS n FROM chat_group_members WHERE group_id = $1 AND is_owner', [g.id]))[0].n, 1);
});

test('a private channel in a project: its people only, and it goes the way of the project', async () => {
  const P = await project('PV', { mgr: 'manager', ali: 'member', sami: 'member', cust: 'client' }), Q = await project('QQ', { mgr: 'manager' });
  const make = (who, b) => who.post('/chat/groups', { name: 'خاصة', project_id: P.id, ...b });
  await err(make(c.out), 404, 'project_not_found'); await err(make(c.cust), 404, 'project_not_found');
  await err(make(c.ali), 403, 'no_groups');
  for (const who of ['obs', 'cust', 'out']) await err(make(c.mgr, { members: [id[who]] }), 404, 'user_not_found');
  // whoever manages channels makes private ones too, whatever the rule for others
  await set({ groups_by: 'admins' });
  const g = ok(await make(c.mgr, { members: [id.ali, id.sami], post: 'all' }), 201).id, url = '/chat/groups/' + g;
  await err(c.mgr.post('/chat/groups', { name: 'x' }), 403, 'no_groups');
  assert.deepEqual(ok(await c.mgr.get('/chat/people?project=' + P.id)).people.map(p => p.username).sort(), ['ali', 'root', 'root2', 'sami']);
  await err(c.ali.get('/chat/people?project=' + Q.id), 404, 'project_not_found');
  assert.deepEqual(ok(await c.ali.get(P.url + '/channels')).groups.map(x => [x.id, x.project_id, x.manage]), [[g, P.id, false]]);
  assert.deepEqual(ok(await c.mgr.get(Q.url + '/channels')).groups, []);
  assert.equal(ok(await c.ali.get(url + '/messages')).conversation.code, 'PV');
  assert.deepEqual(ok(await admin.get(P.url + '/channels')).groups, [], 'an administrator who is not a member does not see it there');
  await say(c.mgr, url, 'before @ali');
  assert.ok((await news(c.ali)).includes('group_mention'));

  // leaving the project ends it for good; coming back does not open what was written meanwhile
  ok(await c.mgr.del(`${P.url}/members/${id.ali}`));
  await err(c.ali.get(url + '/messages'), 404, 'group_not_found');
  ok(await c.mgr.post(P.url + '/members', { user_id: id.ali, role: 'member' }), 201);
  await err(c.ali.get(url + '/messages'), 404, 'group_not_found');
  ok(await c.mgr.post(url + '/members', { user_ids: [id.ali] }));
  assert.deepEqual(await texts(c.ali, url), []);
  // the only owner leaves the project: another member takes over
  ok(await admin.del(`${P.url}/members/${id.mgr}`));
  assert.equal((await db('SELECT count(*)::int AS n FROM chat_group_members WHERE group_id = $1 AND is_owner', [g]))[0].n, 1);
  // a role without conversations closes it, an archived project makes it read-only
  ok(await admin.patch(`${P.url}/members/${id.ali}`, { role: 'client' }));
  await err(c.ali.get(url + '/messages'), 404, 'group_not_found');
  assert.equal(ok(await c.sami.get(url)).members.find(m => m.username === 'ali').takes_part, false);
  ok(await admin.patch(P.url, { status: 'archived' }));
  assert.equal(await closed(c.sami, url), 'project_archived');
  await err(c.sami.post(url + '/messages', { text: 'x' }), 409, 'project_archived');
  const row = ok(await admin.get('/chat-admin/groups')).groups.find(x => x.id === g);
  assert.deepEqual([row.code, row.project_archived], ['PV', true]);
});

test('a public channel can be made for announcements at once', async () => {
  const ch = ok(await c.mgr.post(A.url + '/channels', { name: 'أخبار', post: 'managers' }), 201).id;
  assert.equal(await closed(c.ali, `${A.url}/channels/${ch}`), 'channel_managers_only');
  assert.equal((await c.mgr.post(A.url + '/channels', { name: 'z', post: 'x' })).status, 400);
});

test('signals of a group reach its members only', async () => {
  const g = await group(c.mgr, 'إشارات', ['ali']), got = {};
  for (const u of ['ali', 'sami', 'root']) { got[u] = ''; const res = await fetch(t.base + '/me/live', { headers: { cookie: (u === 'root' ? admin : c[u]).cookie() } }), dec = new TextDecoder(); (async () => { for await (const b of res.body) got[u] += dec.decode(b); })().catch(() => {}); }
  await say(c.mgr, g.url, 'text-of-it');
  await new Promise(r => setTimeout(r, 80));
  assert.ok(got.ali.includes(`"group_id":${g.id}`) && !got.ali.includes('text-of-it'));
  assert.ok(!got.sami.includes('group_id') && !got.root.includes('group_id'));
});
