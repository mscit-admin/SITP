// /api/chat — the signed-in person's own conversations: direct messages, and an overview with their channels.
// A direct thread is open to its two people and nobody else: there is no way around openThread, for administrators either.
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { rolesWith } from '../services/access.js';
import { addMessage, audience, contacts, deleteMessage, editMessage, getMessage, listChannels, listGroups, listThreads, markRead, mayDirect, messageText, openGroup, openThread, page, setMuted, startThread, takesPart, totalUnread } from '../services/chat.js';
import { chatOf } from '../services/chatrules.js';
import { mayCreate } from '../services/groups.js';
import { signal } from '../services/live.js';
import { bool, forbidden, id, idParam, parse, str } from '../utils/http.js';
import { groupRoutes } from './groups.js';

// The routes of the messages of a conversation, the same for a channel and a direct thread.
//   open(req, db, options) → conv; change(req, fn): a transaction for a change
export function messageRoutes(r, url, { guards = [], open, change }) {
  const read = req => open(req, { query });
  const at = (q, f) => (q[f] === undefined ? undefined : f === 'after' && q[f] === '0' ? 0 : id(/^\d{1,10}$/.test(q[f]) ? Number(q[f]) : null, f));      // after=0: from the beginning
  // fn(db, conv) → { message, mentioned, changed }
  const write = async (req, fn, edited) => {
    const { conv, to, out } = await change(req, async db => {
      const conv = await open(req, db, { lock: true }), to = await audience(db, conv);
      return { conv, to, out: await fn(db, conv) };
    });
    if (out.changed ?? true) signal(to, 'chat', { ...conv.key, ...(edited ? { message_id: out.message.id } : {}) });      // message_id: an older message changed
    signal(out.mentioned, 'notifications');
    return out.message;
  };
  const spec = { text: messageText, reply_to: id };

  r.get(url + '/messages', ...guards, async (req, res) => {
    const [before, after, around] = ['before', 'after', 'around'].map(f => at(req.query, f));
    res.json(await page(req.user, await read(req), { before, after, around }));
  });
  r.get(url + '/messages/:messageId', ...guards, async (req, res) => res.json(await getMessage({ query }, await read(req), idParam(req.params.messageId))));
  r.post(url + '/messages', ...guards, async (req, res) => {
    const b = parse(req.body, spec, { required: ['text'] });
    res.status(201).json(await write(req, (db, conv) => addMessage(db, req.user, conv, b)));
  });
  r.patch(url + '/messages/:messageId', ...guards, async (req, res) => {
    const m = idParam(req.params.messageId), b = parse(req.body, { text: messageText }, { required: ['text'] });
    res.json(await write(req, (db, conv) => editMessage(db, req.user, conv, m, b.text), true));
  });
  r.delete(url + '/messages/:messageId', ...guards, async (req, res) => {
    const m = idParam(req.params.messageId);
    res.json(await write(req, (db, conv) => deleteMessage(db, req, conv, m), true));
  });
  // the signal to oneself is for the other tabs and devices; last_id: only the mark moved
  r.post(url + '/read', ...guards, async (req, res) => {
    const b = parse(req.body, { last_id: id }, { required: ['last_id'] }), conv = await read(req);
    if (await markRead(req.user, conv, b.last_id)) signal([req.user.id], 'chat', { ...conv.key, last_id: b.last_id });
    res.json({ ok: true });
  });
  r.put(url + '/mute', ...guards, async (req, res) => {
    const b = parse(req.body, { muted: bool }, { required: ['muted'] }), conv = await read(req);
    await setMuted(req.user, conv, b.muted);
    signal([req.user.id], 'chat', conv.key);
    res.json({ ok: true });
  });
}

const r = Router();
// open: whether the page has a use for them
r.get('/unread', async (req, res) => {
  const open = (await chatOf(req.user)).open && await takesPart(req.user.id);
  res.json({ unread: open ? await totalUnread(req.user) : 0, open });
});
r.use(async (req, res, next) => {
  // someone who no longer takes part (now a client) still reads their earlier direct messages
  const { open, settings } = await chatOf(req.user);
  if (!open) throw forbidden({ reason: !settings.enabled ? 'chat_off' : 'chat_closed' });
  next();
});
r.get('/', async (req, res) => {
  const [projects, threads, groups, { write }, make, part, direct] = await Promise.all([listChannels(req.user), listThreads(req.user), listGroups(req.user), chatOf(req.user), mayCreate(req.user), takesPart(req.user.id), mayDirect(req.user)]);
  res.json({ projects, threads, groups, may: { groups: make, direct: write && part && direct } });
});
r.get('/people', async (req, res) => {
  const project = req.query.project === undefined ? null : idParam(req.query.project);
  if (project) await mayCreate(req.user, project);       // 404 for a project that is not theirs
  res.json(await contacts(req.user, str(req.query.q, 60).replaceAll('\0', ''), { group: req.query.group === '1', project }));
});
r.post('/threads', async (req, res) => {
  const b = parse(req.body, { user_id: id }, { required: ['user_id'] });
  res.json(await startThread(req.user, b.user_id));
});
messageRoutes(r, '/threads/:threadId', { open: (req, db, o) => openThread(db, req.user, idParam(req.params.threadId), o),
  // the permissions are read before the transaction takes its connection; projectScope does that for a channel
  change: async (req, fn) => { await rolesWith('chat.use'); return tx(fn); } });
messageRoutes(r, '/groups/:groupId', { open: (req, db, o) => openGroup(db, req.user, idParam(req.params.groupId), o), change: async (req, fn) => { await rolesWith('chat.use'); return tx(fn); } });
groupRoutes(r);

export default r;
