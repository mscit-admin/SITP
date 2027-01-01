import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../lib/api.js';
import { channelTitle } from './chat/shared.js';
import { taskUrl } from './TaskBits.jsx';

// What the search of the server answers (backend/src/services/search.js), for the quick search and the page of results.
export const TYPES = ['project', 'task', 'file', 'note', 'message'];
export const ICON = { project: 'projects', task: 'tasks', file: 'report', note: 'tasks', message: 'chat' };
const latin = s => s.replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660);
// a word of two characters, or a number
export const enough = q => q.trim().split(/\s+/).some(w => [...w].length > 1) || /^\d$/.test(latin(q.trim()));

// Text in parts, every second one a match.
export const Marked = ({ parts }) => parts.map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s));

export const linkTo = (type, x) => (type === 'project' ? `/projects/${x.id}` : type === 'task' ? taskUrl(x.project_id, x.number) : type === 'message' ? `/chat/${x.channel_id ? 'c/' + x.channel_id : x.group_id ? 'g/' + x.group_id : 'd/' + x.thread_id}?m=${x.id}`
  : `${taskUrl(x.project_id, x.number)}?${type}=${x.id}`);
export const placeOf = (t, x) => (x.channel_id ? '# ' + channelTitle(t, { name: x.channel, is_general: x.channel_general }) : x.group_id ? x.group_name : t('sr_direct', { name: x.other }));

// → { data, error, busy }: the results for q, asked for after a pause. A question that is no longer wanted is given up.
// What is shown stays until the next answer. again: changes to ask once more.
export function useSearch(q, type, { pause = 0, again = 0 } = {}) {
  const [state, set] = useState({ data: null, error: null, busy: false });
  useEffect(() => {
    if (!enough(q)) { set({ data: null, error: null, busy: false }); return; }
    const stop = new AbortController();
    set(s => ({ ...s, busy: true }));
    const id = setTimeout(() => api.get('/search' + qs({ q, type }), stop.signal).then(r => { if (!stop.signal.aborted) set({ data: r.results, error: null, busy: false }); },
      error => { if (!stop.signal.aborted) set({ data: null, error, busy: false }); }), pause);
    return () => { clearTimeout(id); stop.abort(); };
  }, [q, type, pause, again]);
  return state;
}

// A result leads to one note or file of a task: ?note=5. → its id. The entry carries data-note={id} and is brought into view once it is there.
export function useArrival(kind, ready) {
  const [params] = useSearchParams(), id = Number(params.get(kind)) || null;
  useEffect(() => { if (id && ready) document.querySelector(`[data-${kind}="${id}"]`)?.scrollIntoView({ block: 'center' }); }, [kind, id, ready]);
  return id;
}
