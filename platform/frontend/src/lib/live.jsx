import { useEffect, useRef } from 'react';

// Live signals from the server (services/live.js there): 'chat', 'notifications', and 'sync' after a gap, when anything
// may have been missed. One tab holds the connection and passes the signals on, because a browser allows few of them.
const here = new EventTarget();
const TYPES = ['chat', 'notifications'];

export function useLive(type, fn) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const on = e => latest.current(e.detail);
    here.addEventListener(type, on);
    return () => here.removeEventListener(type, on);
  }, [type]);
}

// Mounted once while someone is signed in.
export default function Live({ userId }) {
  useEffect(() => {
    const key = 'pmp.live.' + userId, bus = 'BroadcastChannel' in window ? new BroadcastChannel(key) : null, stop = new AbortController();
    const local = (type, detail) => here.dispatchEvent(new CustomEvent(type, { detail }));
    if (bus) bus.onmessage = e => local(e.data.type, e.data.detail);
    const tell = (type, detail) => { local(type, detail); bus?.postMessage({ type, detail }); };
    const hold = () => new Promise(done => {
      let source, timer, opened = false;
      const open = () => {
        source = new EventSource('/api/me/live');
        source.onopen = () => { if (opened) tell('sync', {}); opened = true; };
        // a lost connection is opened again by the browser; after a refusal (server restarting, signed out) it is not
        source.onerror = () => { if (source.readyState === EventSource.CLOSED) { clearTimeout(timer); timer = setTimeout(open, 15_000); } };
        for (const t of TYPES) source.addEventListener(t, e => tell(t, JSON.parse(e.data)));
      };
      open();
      stop.signal.addEventListener('abort', () => { clearTimeout(timer); source.close(); done(); }, { once: true });
    });
    if (navigator.locks) navigator.locks.request(key, { signal: stop.signal }, () => { local('sync', {}); return hold(); }).catch(() => {});
    else hold();
    return () => { stop.abort(); bus?.close(); };
  }, [userId]);
  return null;
}
