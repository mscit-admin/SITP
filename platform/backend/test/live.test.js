// Live signals, and who is meant by a mention.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from './helper.js';

let t, live, mentions, ali, aliId, admin;
before(async () => {
  t = await start();
  live = await import('../src/services/live.js');
  mentions = await import('../src/services/mentions.js');
  await t.addUser('root', { admin: true }); aliId = await t.addUser('ali');
  admin = await t.signIn('root'); ali = await t.signIn('ali');
});
after(() => { live.closeStreams(); return t.stop(); });

// reads until `n` signals have come, or the stream ends
async function listen(c) {
  const res = await fetch(t.base + '/me/live', { headers: { cookie: c.cookie() } }), got = [], dec = new TextDecoder();
  const over = (async () => { for await (const b of res.body) got.push(dec.decode(b)); })().catch(() => {});
  return { res, over, text: () => got.join('') };
}
const soon = () => new Promise(r => setTimeout(r, 60));

test('signals reach only the person they are for, and stop with the session', async () => {
  assert.equal((await t.client().get('/me/live')).status, 401);
  const a = await listen(ali), r = await listen(admin);
  assert.match(a.res.headers.get('content-type'), /event-stream/);
  assert.equal(a.res.headers.get('x-accel-buffering'), 'no');
  live.signal([aliId, aliId], 'notifications', { x: 1 });
  await soon();
  assert.equal(a.text().split('event: notifications').length, 2);
  assert.ok(!r.text().includes('event:'));
  await live.beat(); await soon();
  assert.match(a.text(), /\n: \n/);
  await admin.del('/security/sessions/user/' + aliId);
  await live.beat();
  await a.over;
  live.signal([aliId], 'chat');
  await soon();
  assert.ok(!a.text().includes('event: chat'));
});

test('mentions: names in a text, and only people who may see it', async () => {
  const n = mentions.mentionedNames;
  assert.deepEqual(n('مرحبا @Ali، راجع @sami. ثم x@mail.ly و@@no و @a'), ['ali', 'sami.', 'sami']);
  assert.deepEqual(n('(@ali) @ali @b-c_d'), ['ali', 'b-c_d']);
  assert.deepEqual(n('@ali و@sara ول@omar، a@no'), ['ali', 'sara', 'omar']);
  ali = await t.signIn('ali');
  const p = (await admin.post('/projects', { code: 'MM', name_ar: 'م', name_en: 'M' })).data.id, clientId = await t.addUser('client1'); await t.addUser('stranger');
  await admin.post(`/projects/${p}/members`, { user_id: aliId, role: 'member' }); await admin.post(`/projects/${p}/members`, { user_id: clientId, role: 'client' });
  assert.deepEqual((await mentions.mentionedUsers(t.pool, p, '@ali @client1 @stranger @root @nobody', 'task.view')).map(u => u.username).sort(), ['ali', 'root']);
});
