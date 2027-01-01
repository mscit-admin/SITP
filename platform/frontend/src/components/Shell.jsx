import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { Logo, useBranding } from '../lib/branding.jsx';
import { useLive } from '../lib/live.jsx';
import { useSession } from '../lib/session.jsx';
import '../styles/shell.css';
import AnnouncementBar from './AnnouncementBar.jsx';
import ChatBadge from './ChatBadge.jsx';
import { enough, ICON, linkTo, Marked, placeOf, TYPES, useSearch } from './Found.jsx';
import Icon from './Icon.jsx';
import { LangButton } from './LangButton.jsx';
import Presence from './Presence.jsx';
import '../styles/attendance.css';

const Ctx = createContext(null);
const KEY = 'pmp.side';
const initials = name => name.trim().split(/\s+/).slice(0, 2).map(w => [...w][0]).join('\u200c').toUpperCase();

// The place a page belongs to: its own part of the sidebar and the path in the bar.
//   { title, to, parent: { label, to }, groups: [{ label?, items: [{ to, label, icon, end? }] }], find?: { url, link(task) } }
// `key` changes when any of it does.
export function usePlace(key, place) {
  const set = useContext(Ctx), latest = useRef(place);
  latest.current = place;
  useEffect(() => { set(latest.current); }, [key, set]);
  useEffect(() => () => set(null), [set]);
}

// Number of unread notifications: read at every page change, at every signal and, in case one is missed, every two minutes.
function Bell() {
  const { t } = useI18n(), { pathname } = useLocation(), [n, setN] = useState(0);
  const read = () => api.get('/me/notifications/count').then(r => setN(r.unread), () => {});
  useLive('notifications', read);
  useLive('sync', read);
  useEffect(() => {
    read();
    const id = setInterval(() => { if (!document.hidden) read(); }, 120_000);
    window.addEventListener('pmp:read', read);
    return () => { clearInterval(id); window.removeEventListener('pmp:read', read); };
  }, [pathname]);
  return <NavLink to="/notifications" className="bar-icon" title={t('notifications')} aria-label={n ? `${t('notifications')}: ${t('unread_n', { n })}` : t('notifications')}><Icon name="bell" size={18} />{n > 0 && <span className="count num" aria-hidden="true">{n > 99 ? '99+' : n}</span>}</NavLink>;
}

function UserMenu() {
  const { t } = useI18n(), { user, signOut } = useSession(), [open, setOpen] = useState(false), box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false); }, key = e => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button').focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="user" ref={box} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button type="button" className="avatar" aria-expanded={open} aria-label={`${t('profile')}: ${user.full_name}`} onClick={() => setOpen(!open)}>{initials(user.full_name)}</button>
      {open && <div className="user-menu" onClick={e => { if (e.target.closest('a')) setOpen(false); }}>
        <p><strong>{user.full_name}</strong><bdi className="muted small">@{user.username}</bdi></p>
        {user.attendance?.mine && <Presence small />}
        <Link to="/profile">{t('profile')}</Link><LangButton save /><button type="button" className="link" onClick={signOut}>{t('sign_out')}</button>
      </div>}
    </div>
  );
}

const Item = ({ to, icon, label, end, count }) => <li><NavLink to={to} end={end} title={label}><Icon name={icon} /><span>{label}</span>{count && <> <span className="count num" aria-label={count.label}>{count.n > 99 ? '99+' : count.n}</span></>}</NavLink></li>;

// The search over the pages, the projects and, inside a project, its tasks, at once; then, after a pause while typing, over
// everything. ERP-125 goes straight to that task.
const short = ([first, ...rest]) => [first.length > 24 ? '…' + first.slice(first.indexOf(' ', first.length - 24) + 1 || -20) : first, ...rest];      // so that the match is in the line
function Finder({ pages, place, onClose }) {
  const { t, nm, errText } = useI18n(), nav = useNavigate(), ref = useRef(null);
  const [q, setQ] = useState(''), [projects, setProjects] = useState([]), [tasks, setTasks] = useState([]), [at, setAt] = useState(0);
  useEffect(() => { ref.current.showModal(); api.get('/projects').then(r => setProjects(r.projects), () => {}); }, []);
  const s = q.trim().toLowerCase(), find = place?.find;
  useEffect(() => {
    if (!find || s.length < 2) { setTasks([]); return; }
    let live = true;
    const id = setTimeout(() => api.get(find.url + '/tasks' + qs({ q: s, limit: 8 })).then(r => live && setTasks(r.tasks), () => {}), 200);
    return () => { live = false; clearTimeout(id); };
  }, [s, find?.url]);                                    // eslint-disable-line react-hooks/exhaustive-deps
  const has = (...x) => x.some(v => v?.toLowerCase().includes(s)), [, code, n] = /^(.+)-(\d{1,9})$/.exec(s) ?? [], direct = projects.find(p => p.code.toLowerCase() === code && p.tasks !== undefined);
  const all = useSearch(q.trim(), '', { pause: 350 }), wide = enough(q);
  const exact = direct && !all.busy && all.data?.task.rows.find(x => x.project_id === direct.id && x.number === Number(n));
  const here = [
    ...(direct && !tasks.some(x => find?.code === direct.code && x.number === Number(n)) ? [{ key: 'n', icon: 'tasks', label: `${direct.code}-${n}`, sub: exact ? nm(exact, 'title').join('') : nm(direct), to: `/projects/${direct.id}/task/${Number(n)}` }] : []),
    ...tasks.map(x => ({ key: 't' + x.id, icon: 'tasks', label: nm(x, 'title'), sub: `${find?.code}-${x.number}`, to: find?.link(x) })),
    ...projects.filter(p => !s || has(p.name_ar, p.name_en, p.code)).slice(0, 6).map(p => ({ key: 'p' + p.id, icon: 'projects', label: nm(p), sub: p.code, to: '/projects/' + p.id })),
    ...pages.filter(p => !s || has(p.label)).slice(0, s ? 8 : 6).map(p => ({ ...p, key: p.to })),
  ], known = new Set(here.map(x => x.to));
  // not the results of what was typed before: Enter would open one of them
  const found = [...here,
    ...(wide && all.data && !all.busy ? TYPES.flatMap(k => all.data[k].rows.filter(x => !known.has(linkTo(k, x))).slice(0, 3).map(x => ({ key: k + x.id, icon: ICON[k], to: linkTo(k, x),
      label: <Marked parts={k === 'file' ? x.name : x.snippet && k !== 'project' && k !== 'task' ? short(x.snippet) : nm(x, k === 'task' ? 'title' : 'name')} />,
      sub: k === 'project' ? x.code : k === 'message' ? `${x.who} · ${placeOf(t, x)}` : `${x.project_code}-${x.number}` }))) : []),
    ...(wide ? [{ key: 'all', icon: 'search', label: t('sr_all', { q: q.trim() }), to: '/search' + qs({ q: q.trim() }) }] : []),
  ], active = Math.min(at, found.length - 1);
  const go = x => { onClose(); nav(x.to); };
  const key = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % (found.length || 1)); }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing && found[active]) { e.preventDefault(); go(found[active]); }
  };
  useEffect(() => { ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <dialog ref={ref} className="finder" aria-label={t('find_anything')} onClose={onClose} onClick={e => { if (e.target === ref.current) ref.current.close(); }}>
      <div className="finder-box"><Icon name="search" /><input type="text" role="combobox" autoComplete="off" autoFocus aria-label={t('find_anything')} aria-expanded="true" aria-controls="finder-list" aria-activedescendant={found[active] ? 'finder-' + active : undefined} placeholder={t('find_hint')} value={q} onChange={e => { setQ(e.target.value); setAt(0); }} onKeyDown={key} /></div>
      <ul id="finder-list" role="listbox" aria-label={t('find_anything')}>{found.map((x, i) => (
        <li key={x.key} id={'finder-' + i} role="option" className={x.key === 'all' ? 'finder-all' : undefined} aria-selected={i === active} onPointerMove={() => setAt(i)} onClick={() => go(x)}><Icon name={x.icon} /><bdi>{x.label}</bdi>{x.sub && <bdi className="muted small">{x.sub}</bdi>}</li>))}</ul>
      <p className="muted finder-none" role="status">{wide && all.busy ? t('sr_busy') : wide && all.error ? errText(all.error) : found.length <= (wide ? 1 : 0) ? t('no_matches') : ''}</p>
    </dialog>
  );
}

// The frame of every page: the sidebar, the bar with the path, the search and the person, and the page itself.
export default function Shell({ children }) {
  const { t } = useI18n(), { user } = useSession(), brand = useBranding(), { pathname } = useLocation();
  const [place, setPlace] = useState(null), [narrow, setNarrow] = useState(() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } });
  const [drawer, setDrawer] = useState(false), [finding, setFinding] = useState(false);
  const fold = useCallback(() => setNarrow(v => { try { localStorage.setItem(KEY, v ? '' : '1'); } catch { /* private mode */ } return !v; }), []);
  useEffect(() => { setDrawer(false); }, [pathname]);
  useEffect(() => {
    const key = e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyK' && !document.querySelector('dialog[open]')) { e.preventDefault(); setFinding(true); }
      else if (e.key === 'Escape') setDrawer(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const main = useMemo(() => [...(user.dashboard ? [{ to: '/dashboard', label: t('dashboard'), icon: 'dashboard' }] : []), { to: '/projects', label: t('projects'), icon: 'projects', end: true }, { to: '/my-tasks', label: t('my_tasks'), icon: 'tasks' }, ...(user.attendance?.mine || user.attendance?.team ? [{ to: '/attendance', label: t('attendance'), icon: 'attendance' }] : [])], [t, user.dashboard, user.attendance]);
  const items = place?.groups.flatMap(g => g.items) ?? [];
  const here = items.filter(i => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(i.to + '/'))).sort((a, b) => b.to.length - a.to.length)[0];
  const task = place?.find && /\/task\/(\d+)$/.exec(pathname)?.[1];
  const alone = [...main, { to: '/chat', label: t('chat') }, { to: '/search', label: t('search') }, { to: '/notifications', label: t('notifications') }, { to: '/profile', label: t('profile') }].find(i => pathname === i.to || pathname.startsWith(i.to + '/'));
  const path = place ? [place.parent, { label: place.title, to: place.to }, here && here.to !== place.to && here, ...(task ? [items.find(i => i.icon === 'tasks'), { label: `${place.find.code}-${task}` }] : [])].filter(Boolean) : [alone].filter(Boolean);
  const pages = [...items.map(i => ({ ...i, sub: place?.title })), ...main, { to: '/notifications', label: t('notifications'), icon: 'bell' }, ...(user.is_system_admin ? [{ to: '/admin', label: t('administration'), icon: 'admin' }] : []), { to: '/profile', label: t('profile'), icon: 'users' }].filter((x, i, l) => l.findIndex(y => y.to === x.to) === i);
  return (
    <Ctx.Provider value={setPlace}>
      <div className={'shell' + (narrow ? ' folded' : '') + (drawer ? ' drawer' : '')}>
        <a className="skip" href="#page">{t('skip_to_page')}</a>
        <aside className="side">
          <Link to="/projects" className="side-brand">{brand.logo ? <Logo src={brand.logo} /> : <span className="side-mark" aria-hidden="true">{[...t('app').trim()][0]}</span>}<strong>{t('app')}</strong></Link>
          <nav aria-label={t('main_menu')}>
            <ul>{main.map(i => <Item key={i.to} {...i} />)}<ChatBadge />{user.is_system_admin && <Item to="/admin" label={t('administration')} icon="admin" />}</ul>
          </nav>
          {place && <nav aria-label={place.title} className="side-place"><p className="side-title"><bdi>{place.title}</bdi></p>
            {place.groups.map((g, i) => <div key={i}>{g.label && <p className="side-group">{g.label}</p>}<ul>{g.items.map(x => <Item key={x.to} {...x} />)}</ul></div>)}</nav>}
          <button type="button" className="side-fold" aria-pressed={narrow} title={t(narrow ? 'side_open' : 'side_fold')} aria-label={t(narrow ? 'side_open' : 'side_fold')} onClick={fold}><Icon name="side" /><span>{t('side_fold')}</span></button>
        </aside>
        {drawer && <div className="side-shade" onClick={() => setDrawer(false)} />}
        <div className="body">
          <header className="bar-top">
            <button type="button" className="bar-icon bar-menu" aria-label={t('main_menu')} aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Icon name="menu" size={18} /></button>
            <nav className="crumbs" aria-label={t('path')}><ol>{path.map((c, i) => <li key={i} aria-current={i === path.length - 1 ? 'page' : undefined}>{i < path.length - 1 && c.to ? <Link to={c.to}><bdi>{c.label}</bdi></Link> : <bdi>{c.label}</bdi>}</li>)}</ol></nav>
            <button type="button" className="bar-find" onClick={() => setFinding(true)} aria-label={t('find_anything')} aria-keyshortcuts="Control+K"><Icon name="search" /><span>{t('find_anything')}</span><kbd dir="ltr">Ctrl K</kbd></button>
            <Bell /><UserMenu />
          </header>
          <AnnouncementBar />
          <main className="page" id="page" tabIndex={-1}>{children}</main>
        </div>
      </div>
      {finding && <Finder pages={pages} place={place} onClose={() => setFinding(false)} />}
    </Ctx.Provider>
  );
}
