import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { useLive } from '../../lib/live.jsx';

const MAX_ID = 2147483647;

// The loaded part of one conversation: { rows, older, newer, conv, missing }. `newer`: the end is not loaded (opened at an
// old message). Requests run one after the other, so an answer never lands on a state it was not asked for;
// only replace() comes in between, so what is kept is taken from cur.current after the answer.
// onNews(added): messages came; onOther(): a signal came without any, so something else changed (a name, members, a rule).
//   scroll.current tells the list what to do after the next change: 'end' | 'open' | 'prepend' | 'target' | null
export function useMessages({ url, isMine, scroll, onNews, onOther }) {
  const [state, set] = useState(null), [error, setError] = useState(null), [stale, setStale] = useState(false);
  const cur = useRef(null), alive = useRef(true), queue = useRef(Promise.resolve()), waiting = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const put = next => { cur.current = next; set(next); };
  const run = fn => (queue.current = queue.current.then(async () => {
    if (!alive.current) return;
    try { await fn(); if (alive.current) setStale(false); } catch (e) {
      if (!alive.current) return;
      if (!cur.current || [403, 404].includes(e.status)) { put(null); setError(e); } else setStale(true);
    }
  }));
  const get = async q => { const r = await api.get(url + '/messages' + q); if (!alive.current) throw new Error('left'); return r; };
  const shape = (r, more = {}) => ({ rows: r.messages, older: r.older, newer: r.newer, conv: r.conversation, missing: false, ...more });

  const load = async target => {
    let r, missing = false;
    if (target) try { r = await get('?around=' + target); } catch (e) { if (e.data?.error !== 'message_not_found') throw e; missing = true; }
    const found = !!r;
    r ??= await get('');
    scroll.current = found ? 'target' : 'open';
    setError(null);
    put(shape(r, { missing }));
  };
  const open = useCallback(target => run(() => load(target)), [url]);                                            // eslint-disable-line react-hooks/exhaustive-deps

  // what came after the last loaded message
  const more = async () => {
    const added = [];
    let r;
    do { r = await get('?after=' + (added.at(-1) ?? cur.current.rows.at(-1) ?? { id: 0 }).id); added.push(...r.messages); } while (r.newer);
    if (added.length) onNews(added); else onOther();
    const s = cur.current;
    put({ ...s, rows: [...s.rows, ...added], conv: { ...r.conversation, first_unread: s.conv.first_unread } });
  };
  // the conversation itself, without its messages
  const about = async () => { const r = await get('?after=' + MAX_ID), s = cur.current; put({ ...s, conv: { ...r.conversation, first_unread: s.conv.first_unread } }); onOther(); };
  const catchUp = () => {
    if (waiting.current) return queue.current;
    waiting.current = true;
    return run(async () => {
      waiting.current = false;
      if (!cur.current) return;
      if (cur.current.newer) { onNews([]); return about(); }          // the reader is somewhere earlier
      await more();
    });
  };
  const loadOlder = () => run(async () => {
    if (!cur.current?.older) return;
    const r = await get('?before=' + cur.current.rows[0].id), s = cur.current;
    scroll.current = 'prepend';
    put({ ...s, rows: [...r.messages, ...s.rows], older: r.older });
  });
  const loadNewer = () => run(async () => {
    if (!cur.current?.newer) return;
    const r = await get('?after=' + cur.current.rows.at(-1).id), s = cur.current;
    put({ ...s, rows: [...s.rows, ...r.messages], newer: r.newer });
  });
  // one message was edited or deleted: itself, and where it is quoted
  const replace = m => {
    const s = cur.current;
    if (s) put({ ...s, rows: s.rows.map(x => (x.id === m.id ? m : x.reply?.id === m.id ? { ...x, reply: { ...x.reply, text: m.text.slice(0, 200), deleted: m.deleted } } : x)) });
  };
  const refreshOne = id => run(async () => {
    if (cur.current?.rows.some(x => x.id === id || x.reply?.id === id)) replace(await api.get(`${url}/messages/${id}`));
  });
  // after a gap anything may have changed: the loaded part is read again
  const refresh = () => run(async () => {
    const s = cur.current;
    if (!s) return load();                                 // it was refused: perhaps no longer
    if (!s.rows.length) return more();
    const last = s.rows.at(-1).id, seen = new Set(s.rows.map(x => x.id));
    let rows = [], r;
    do { r = await get('?after=' + (rows.at(-1)?.id ?? s.rows[0].id - 1)); rows = [...rows, ...r.messages]; } while (r.newer && !(s.newer && rows.at(-1).id >= last));
    const added = rows.filter(x => !seen.has(x.id) && x.id > last);
    if (added.length) onNews(added);
    put({ ...s, rows, newer: r.newer, conv: { ...r.conversation, first_unread: s.conv.first_unread } });
  });

  useLive('chat', d => {
    // no conversation named: a rule for all of them, or for this person, changed
    if (!d.channel_id && !d.thread_id && !d.group_id) return run(() => (cur.current ? about() : load()));
    if (!isMine(d) || d.last_id) return;
    if (d.message_id) refreshOne(d.message_id); else catchUp();
  });
  useLive('sync', refresh);
  return { state, error, stale, open, catchUp, loadOlder, loadNewer, replace, refresh };
}
