import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { useLive } from '../../lib/live.jsx';

// Runs fn at once, and for calls that follow within `ms` once more at the end: a burst of signals is one or two requests.
export function useSoon(fn, ms = 600) {
  const latest = useRef(fn), timer = useRef(null), again = useRef(false);
  latest.current = fn;
  useEffect(() => () => { clearTimeout(timer.current); timer.current = null; }, []);
  return useCallback(() => {
    if (timer.current) { again.current = true; return; }
    const go = () => { again.current = false; latest.current(); timer.current = setTimeout(() => { timer.current = null; if (again.current) go(); }, ms); };
    go();
  }, [ms]);
}

// The list of conversations. A refresh that fails for a moment keeps what is on screen.
export function useOverview(url) {
  const [state, set] = useState({ data: null, error: null }), run = useRef(0);
  const reload = useCallback(async () => {
    const n = ++run.current;
    try { const data = await api.get(url); if (n === run.current) set({ data, error: null }); }
    catch (e) {
      let error = e;
      // the channels of a project only say "no permission"; the conversations of everybody say why
      if (e.status === 403 && !e.data?.reason) error = await api.get('/chat').then(() => e, x => (x.status === 403 ? x : e));
      if (n === run.current) set(s => (s.data && !(error.status >= 400 && error.status < 429) ? s : { data: null, error }));
    }
  }, [url]);
  const soon = useSoon(reload);
  useEffect(() => { reload(); }, [reload]);
  useLive('chat', soon);
  useLive('sync', soon);
  return { ...state, reload };
}

// What was typed and not sent, kept while the page is open. The key begins with the person: another one may sign in here.
const drafts = new Map(), EMPTY = { text: '', reply: null };
export const getDraft = key => drafts.get(key) ?? EMPTY;
export const setDraft = (key, d) => { if (d.text || d.reply) drafts.set(key, d); else drafts.delete(key); };

export function useWide() {
  const q = '(min-width: 761px)', [wide, set] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), on = () => set(m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, []);
  return wide;
}

// The people who can be mentioned: `url` answers with { people }, or for a group with its { members }. A reload that fails keeps the last ones.
export function usePeople(url) {
  const [people, set] = useState([]);
  const read = useSoon(() => url && api.get(url).then(r => set(r.people ?? r.members.filter(m => m.takes_part)), () => {}), 3000);
  useEffect(() => { read(); }, [url, read]);
  return [people, read];
}
// Whether what was written at `at` can still be changed; says so again when the time is over. minutes 0: always.
export function useInTime(at, minutes) {
  const left = minutes ? new Date(at).getTime() + minutes * 60_000 - Date.now() : Infinity, [, again] = useState(0), open = left > 0;
  useEffect(() => { if (!open || !minutes) return; const id = setTimeout(() => again(n => n + 1), left + 50); return () => clearTimeout(id); }, [at, minutes, open]);        // eslint-disable-line react-hooks/exhaustive-deps
  return open;
}
export const count = n => (n > 99 ? '99+' : n);
export const clock = (d, lang) => new Date(d).toLocaleTimeString(lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
export const dayOf = d => new Date(d).toDateString();
export const channelTitle = (t, c) => (c.is_general ? t('chat_general') : c.name);
