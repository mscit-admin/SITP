// Live signals to the open pages of a person (server-sent events). A signal says only THAT something changed and where;
// the page then reads it through the normal routes, which check access. One server process.
import { sessionIsLive } from '../middleware/auth.js';
import { logger } from './logs.js';

const BEAT = 25_000;                                     // below the 60 s after which nginx drops a silent connection
const MAX = 10;                                          // streams of one person; the oldest gives way
const streams = new Map();                               // user id → Set of { res, sid }

const drop = (userId, s) => {
  const mine = streams.get(userId);
  mine?.delete(s);
  if (!mine?.size) streams.delete(userId);
  s.res.end();
};
const write = (s, text) => { if (!s.res.writableEnded) s.res.write(text); };

export function openStream(req, res) {
  const userId = req.user.id, s = { res, sid: req.session.id }, mine = streams.get(userId) ?? new Set();
  streams.set(userId, mine.add(s));
  if (mine.size > MAX) drop(userId, mine.values().next().value);
  // X-Accel-Buffering: nginx passes every signal on at once
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  write(s, 'retry: 3000\n\n');
  res.on('close', () => drop(userId, s));
}

// Call it after the transaction has been committed. type: 'chat' | 'notifications'
export function signal(userIds, type, data = {}) {
  for (const id of new Set(userIds)) for (const s of streams.get(id) ?? []) write(s, `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

// Keeps the connections open, and closes those whose session has ended.
export async function beat() {
  for (const [userId, mine] of [...streams]) for (const s of [...mine]) {
    try { if (await sessionIsLive(s.sid)) write(s, ': \n\n'); else drop(userId, s); } catch (e) { logger.warn({ err: e.message }, 'live signals: check failed'); }
  }
}
setInterval(beat, BEAT).unref();
export const closeStreams = () => { for (const [userId, mine] of [...streams]) for (const s of [...mine]) drop(userId, s); };
