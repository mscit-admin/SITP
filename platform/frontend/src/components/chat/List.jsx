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

// Channels by project, then groups, then direct messages. Archived ones appear when asked for, when searched, or while open.
export default function List({ data, base, single, active, onNewChannel, onNewDirect, onNewGroup }) {
  const { t, nm } = useI18n(), [q, setQ] = useState(''), [all, setAll] = useState(false);
  const s = q.trim().toLowerCase(), has = (...x) => x.some(v => v?.toLowerCase().includes(s)), is = (type, id) => active?.type === type && active.id === id;
  const old = (p, c) => !single && p.archived || c.archived;
  const every = data.groups ?? [], hidden = data.projects.flatMap(p => p.channels.filter(c => old(p, c))).length + every.filter(g => g.archived).length;
  const projects = data.projects.map(p => ({ ...p, channels: p.channels.filter(c => (s ? has(channelTitle(t, c), p.name_ar, p.name_en, p.code) : all || !old(p, c)) || is('c', c.id)) })).filter(p => p.channels.length);
  const groups = every.filter(g => (s ? has(g.name) : all || !g.archived) || is('g', g.id));
  const threads = data.threads.filter(d => !s || has(d.full_name, d.username) || is('d', d.id));
  return (
    <>
      <div className="chat-tools">
        <input type="search" aria-label={t('chat_search')} placeholder={t('chat_search')} value={q} onChange={e => setQ(e.target.value)} />
        {(onNewDirect || onNewGroup) && <div className="chat-new">{onNewDirect && <button type="button" className="btn" onClick={onNewDirect}>{t('chat_new_direct')}</button>}
          {onNewGroup && <button type="button" className="btn" onClick={onNewGroup}>{t('chat_new_group')}</button>}</div>}
      </div>
      <div className="chat-rows">
        {projects.map(p => (
          <section key={p.id} aria-label={nm(p)}>
            <div className="chat-group"><h2>{single ? t('chat') : <><bdi>{nm(p)}</bdi> <bdi className="code">{p.code}</bdi></>}</h2>
              {p.manage && !p.archived && <button type="button" className="btn small" aria-label={t('chat_new_channel_in', { name: nm(p) })} title={t('chat_new_channel')} onClick={() => onNewChannel(p)}>+</button>}</div>
            <ul>{p.channels.map(c => <Row key={c.id} to={`${base}/c/${c.id}`} x={{ ...c, archived: old(p, c) }} active={is('c', c.id)}># <bdi>{channelTitle(t, c)}</bdi></Row>)}</ul>
          </section>
        ))}
        {groups.length > 0 && <section aria-label={t('chat_groups')}>
          <div className="chat-group"><h2>{t('chat_groups')}</h2></div>
          <ul>{groups.map(g => <Row key={g.id} to={`${base}/g/${g.id}`} x={g} active={is('g', g.id)}><bdi>{g.name}</bdi></Row>)}</ul>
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
