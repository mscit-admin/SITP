import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import '../styles/admin-system.css';

const EVERY = 5 * 60_000;
export const announcementsChanged = () => window.dispatchEvent(new Event('pmp:announcements'));

// Current announcements, under the top bar of every page. Dismissed ones are kept per user in this browser as
// { id: version }; the version changes with the text, so an edited message shows again.
export default function AnnouncementBar() {
  const { t, nm } = useI18n(), key = `pmp.announcements.${useSession().user.id}`;
  const [list, setList] = useState([]);
  const [hidden, setHidden] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } });
  useEffect(() => {
    let last = 0, live = true;
    const read = () => { last = Date.now(); api.get('/announcements').then(r => live && setList(r.announcements), () => live && setList([])); };
    const due = () => { if (!document.hidden && Date.now() - last >= EVERY - 1000) read(); };
    read();
    const id = setInterval(due, EVERY);
    document.addEventListener('visibilitychange', due);
    window.addEventListener('pmp:announcements', read);
    return () => { live = false; clearInterval(id); document.removeEventListener('visibilitychange', due); window.removeEventListener('pmp:announcements', read); };
  }, []);
  const hide = a => {
    // only messages that still show are kept, so the record does not grow
    const next = Object.fromEntries(list.filter(x => x.id === a.id || hidden[x.id] === x.version).map(x => [x.id, x.version]));
    setHidden(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode: hidden until the page is reloaded */ }
  };
  const shown = list.filter(a => hidden[a.id] !== a.version);
  if (!shown.length) return null;
  return (
    <section aria-label={t('ann_bar')}><ul className="ann-bar">{shown.map(a => {
      const text = nm(a, 'text');
      return <li key={a.id} className={a.kind}><div><p dir="auto">{a.kind === 'warning' && <strong>{t('ann_warning')}: </strong>}{text}</p>
        <button className="btn small" aria-label={t('ann_hide_this', { text: text.slice(0, 60) })} onClick={() => hide(a)}>{t('ann_hide')}</button></div></li>;
    })}</ul></section>
  );
}
