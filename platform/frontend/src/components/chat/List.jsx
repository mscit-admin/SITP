import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useI18n } from '../../i18n/index.jsx';
import { Check, Tag } from '../ui.jsx';
import { channelTitle, count } from './shared.js';

function Row({ to, x, active, children }) {
  const { t } = useI18n(), n = x.unread;
  return (
    <li><NavLink to={to} className={() => 'chat-row' + (active ? ' active' : '') + (n ? ' unread' : '') + (x.muted ? ' muted-row' : '')} aria-current={active ? 'page' : undefined}>
      <span className="chat-name">{children}</span>
      {x.post === 'managers' && <Tag kind="info">{t('chat_announcements')}</Tag>}{x.archived && <Tag>{t('archived')}</Tag>}{x.muted && <span className="muted small">{t('chat_muted')}</span>}
      {n > 0 && <span className="chat-n num" aria-label={t('chat_unread', { n: count(n) })}>{count(n)}</span>}
    </NavLink></li>
  );
}

const Lock = () => { const { t } = useI18n(); return <span role="img" aria-label={t('chat_kind_private')} title={t('chat_kind_private')} className="chat-lock"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 1a3.5 3.5 0 0 0-3.5 3.5V7H4a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-.5V4.5A3.5 3.5 0 0 0 8 1Zm2 6H6V4.5a2 2 0 1 1 4 0V7Z" /></svg></span>; };

// Channels by project, public (#) and private (a lock) together, then private ones apart from projects, then direct messages. Archived ones appear when asked for, when searched, or while open.
export default function List({ data, base, single, active, onNewChannel, onNewDirect }) {
  const { t, nm } = useI18n(), [q, setQ] = useState(''), [all, setAll] = useState(false);
  const s = q.trim().toLowerCase(), has = (...x) => x.some(v => v?.toLowerCase().includes(s)), is = (type, id) => active?.type === type && active.id === id;
  const old = (p, c) => !single && p.archived || c.archived;
  const by = new Map(data.projects.map(p => [p.id, p])), dead = g => (by.has(g.project_id) ? old(by.get(g.project_id), g) : g.archived), every = data.groups ?? [];
  const hidden = data.projects.flatMap(p => p.channels.filter(c => old(p, c))).length + every.filter(dead).length;
  const seen = (g, p) => (s ? has(g.name, p?.name_ar, p?.name_en, p?.code) : all || !dead(g)) || is('g', g.id);
  const projects = data.projects.map(p => ({ ...p, channels: p.channels.filter(c => (s ? has(channelTitle(t, c), p.name_ar, p.name_en, p.code) : all || !old(p, c)) || is('c', c.id)), closed: every.filter(g => g.project_id === p.id && seen(g, p)) })).filter(p => p.channels.length || p.closed.length);
  const groups = every.filter(g => !by.has(g.project_id) && seen(g)), may = data.may?.groups, make = may || data.projects.some(p => p.manage && !p.archived);
  const lock = g => <Row key={'g' + g.id} to={`${base}/g/${g.id}`} x={{ ...g, archived: dead(g) }} active={is('g', g.id)}><Lock /> <bdi>{g.name}</bdi></Row>;
  const threads = data.threads.filter(d => !s || has(d.full_name, d.username) || is('d', d.id));
  return (
    <>
      <div className="chat-tools">
        <input type="search" aria-label={t('chat_search')} placeholder={t('chat_search')} value={q} onChange={e => setQ(e.target.value)} />
        {(onNewDirect || (make && !single)) && <div className="chat-new">{make && !single && <button type="button" className="btn" onClick={() => onNewChannel(null)}>{t('chat_new_channel')}</button>}
          {onNewDirect && <button type="button" className="btn" onClick={onNewDirect}>{t('chat_new_direct')}</button>}</div>}
      </div>
      <div className="chat-rows">
        {projects.map(p => (
          <section key={p.id} aria-label={nm(p)}>
            <div className="chat-group"><h2>{single ? t('chat') : <><bdi>{nm(p)}</bdi> <bdi className="code">{p.code}</bdi></>}</h2>
              {(p.manage || may) && !p.archived && <button type="button" className="btn small" aria-label={t('chat_new_channel_in', { name: nm(p) })} title={t('chat_new_channel')} onClick={() => onNewChannel(p)}>+</button>}</div>
            <ul>{p.channels.map(c => <Row key={c.id} to={`${base}/c/${c.id}`} x={{ ...c, archived: old(p, c) }} active={is('c', c.id)}># <bdi>{channelTitle(t, c)}</bdi></Row>)}{p.closed.map(lock)}</ul>
          </section>
        ))}
        {groups.length > 0 && <section aria-label={t('chat_no_project')}>
          <div className="chat-group"><h2>{t('chat_no_project')}</h2></div>
          <ul>{groups.map(lock)}</ul>
        </section>}
        {!single && (threads.length > 0 || (!s && onNewDirect)) && <section aria-label={t('chat_direct')}>
          <div className="chat-group"><h2>{t('chat_direct')}</h2></div>
          {threads.length ? <ul>{threads.map(d => <Row key={d.id} to={`${base}/d/${d.id}`} x={d} active={is('d', d.id)}><bdi title={'@' + d.username}>{d.full_name}</bdi></Row>)}</ul> : <p className="muted small">{t('chat_no_direct')}</p>}
        </section>}
        {s && !projects.length && !groups.length && !threads.length && <p className="muted">{t('chat_no_match')}</p>}
        {!s && hidden > 0 && <Check label={t('chat_show_archived', { n: hidden })} value={all} onChange={setAll} />}
      </div>
    </>
  );
}
