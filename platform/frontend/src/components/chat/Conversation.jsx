import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { useSession } from '../../lib/session.jsx';
import { Confirm, useToast } from '../ui.jsx';
import Composer from './Composer.jsx';
import Message from './Message.jsx';
import { dayOf, usePeople } from './shared.js';
import { useMessages } from './useMessages.js';

const NEAR = 60, GAP = 10 * 60_000;                      // pixels from the end that count as "at the end"; a pause that begins a new block

// One open conversation. where: { url, key: { channel_id } | { thread_id } | { group_id }, people: who can be mentioned (an address), code, projectId, manage }.
// Mount it with a key of the conversation; `target` may change while it is open. children(conv): the head.
// onGone: the conversation is not there for this person any more; without it the page says so here.
export default function Conversation({ where, name, target, onGone, children }) {
  const { t, errText, day } = useI18n(), { user } = useSession(), { attempt } = useToast();
  const box = useRef(null), scroll = useRef(null), stick = useRef(true), before = useRef(null), read = useRef(0), away = useRef(false);
  const [line, setLine] = useState(null), [news, setNews] = useState(false), [end, setEnd] = useState(true), [mark, setMark] = useState(null), [quiet, setQuiet] = useState(true);
  const [reply, setReply] = useState(null), [ask, setAsk] = useState(null);
  const [field, id] = Object.entries(where.key)[0];
  const [people, readPeople] = usePeople(where.people);

  const { state, error, stale, open, catchUp, loadOlder, loadNewer, replace, refresh } = useMessages({ url: where.url, isMine: d => d[field] === id, scroll, onOther: readPeople, onNews: added => {
    const others = added.filter(m => m.user_id !== user.id);
    // the line stands above the first message that came while nobody was looking
    if (document.hidden && !away.current && others.length) { away.current = true; setLine(others[0].id); }
    if (!stick.current && (others.length || !added.length)) setNews(true);
  } });

  // history that is put on screen is not announced, only what arrives
  const quietly = work => { setQuiet(true); return work.then(() => setTimeout(() => setQuiet(false), 300)); };

  // ---- opening, and jumping to a message ----
  const shown = mid => box.current?.querySelector(`[data-id="${mid}"]`);
  const jump = mid => { const el = shown(mid); if (!el) return false; box.current.scrollTop = el.offsetTop - box.current.clientHeight / 3; setMark(mid); return true; };
  useEffect(() => { if (!target || !jump(target)) quietly(open(target)); }, [target, open]);         // eslint-disable-line react-hooks/exhaustive-deps
  const wanted = useRef(target);
  const quote = mid => { if (!jump(mid)) { setMark(mid); wanted.current = mid; quietly(open(mid)); } };
  useEffect(() => { wanted.current = target; }, [target]);
  const toEnd = () => { setNews(false); if (state?.newer) quietly(open()); else box.current.scrollTop = box.current.scrollHeight; };

  // ---- the place in the list after each change ----
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !state) return;
    const act = scroll.current;
    scroll.current = null;
    if (act === 'prepend') el.scrollTop = before.current.top + el.scrollHeight - before.current.height;
    else if (act === 'target') jump(wanted.current);
    else if (act === 'open') {
      setLine(state.conv.first_unread);
      const first = state.rows.some(m => m.id === state.conv.first_unread) && shown(state.conv.first_unread);
      el.scrollTop = first ? Math.max(0, first.offsetTop - 70) : el.scrollHeight;
    } else if (act === 'end' || stick.current) el.scrollTop = el.scrollHeight;
    look();
  }, [state]);                                           // eslint-disable-line react-hooks/exhaustive-deps
  const look = () => {
    const el = box.current;
    if (!el) return;
    stick.current = !state?.newer && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
    before.current = { top: el.scrollTop, height: el.scrollHeight };
    setEnd(stick.current);
    if (stick.current) setNews(false);
  };
  const loading = useRef(false);
  const side = async load => { if (loading.current) return; loading.current = true; await quietly(load()); loading.current = false; };
  const onScroll = () => {
    look();
    const el = box.current;
    if (state?.older && el.scrollTop < 200) side(loadOlder);
    else if (state?.newer && el.scrollHeight - el.scrollTop - el.clientHeight < 200) side(loadNewer);
  };
  // the box of the text grows, the keyboard of a phone opens: the end stays in view
  const ready = !!state;
  useEffect(() => {
    if (!ready) return;
    const o = new ResizeObserver(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; });
    o.observe(box.current);
    return () => o.disconnect();
  }, [ready]);

  // ---- read: what is loaded to the end in a visible tab ----
  useEffect(() => {
    const go = () => {
      if (document.hidden) return;
      away.current = false;
      const last = state?.rows.at(-1)?.id;
      if (!last || state.newer || last <= read.current || (read.current && !state.rows.some(m => m.id > read.current && m.user_id !== user.id))) return;
      const old = read.current;
      read.current = last;
      api.post(where.url + '/read', { last_id: last }).catch(() => { read.current = old; });         // tried again at the next message or return to the tab
    };
    go();
    document.addEventListener('visibilitychange', go);
    return () => document.removeEventListener('visibilitychange', go);
  }, [state, where.url, user.id]);

  const send = async body => {
    try { await api.post(where.url + '/messages', body); }
    // the answer may have been lost after the message was stored, or the conversation was closed: show what is there now
    catch (e) { refresh(); throw e; }
    setLine(null);
    scroll.current = 'end'; stick.current = true;
    if (state.newer) quietly(open()); else catchUp();
  };
  const change = async (m, text) => replace(await api.patch(`${where.url}/messages/${m.id}`, { text }));

  const gone = !!onGone && error?.status === 404;
  useEffect(() => { if (gone) onGone(); }, [gone]);        // eslint-disable-line react-hooks/exhaustive-deps
  if (gone) return null;
  if (error) return <div className="empty chat-error" role="alert"><p>{[403, 404].includes(error.status) && !error.data?.reason ? t('chat_no_access') : errText(error)}</p>{![403, 404].includes(error.status) && <button className="btn" onClick={() => quietly(open(target))}>{t('retry')}</button>}</div>;
  if (!state) return <p className="empty muted">{t('loading')}</p>;
  const { rows, older, newer, conv } = state;
  const label = d => { const k = dayOf(d), now = new Date(); if (k === now.toDateString()) return t('chat_today'); now.setDate(now.getDate() - 1); return k === now.toDateString() ? t('chat_yesterday') : day(d); };
  return (
    <>
      {children({ ...conv, reload: refresh })}
      {state.missing && <p className="notice chat-note" role="status">{t('chat_target_gone')}</p>}
      {stale && <p className="notice chat-note" role="alert">{t('chat_stale')} <button className="btn small" onClick={refresh}>{t('retry')}</button></p>}
      <div className="chat-scroll">
        <div className="chat-log" ref={box} onScroll={onScroll} role="log" aria-live={quiet ? 'off' : 'polite'} aria-relevant="additions" aria-label={t('chat_log', { name })} tabIndex={0}>
          {older && <p className="chat-more"><button type="button" className="btn small" onClick={() => side(loadOlder)}>{t('chat_older')}</button></p>}
          {!rows.length && <p className="empty muted">{t('chat_empty')}</p>}
          {rows.map((m, i) => {
            const p = rows[i - 1], own = m.user_id === user.id, first = !p || dayOf(p.created_at) !== dayOf(m.created_at), fresh = line === m.id;
            const head = first || fresh || p.user_id !== m.user_id || new Date(m.created_at) - new Date(p.created_at) > GAP;
            return (
              <Fragment key={m.id}>
                {first && <p className="chat-day"><span>{label(m.created_at)}</span></p>}
                {fresh && <p className="chat-line"><span>{t('chat_new_line')}</span></p>}
                {head && <p className={'chat-who' + (own ? ' own' : '')}>{own ? t('chat_you') : <bdi title={'@' + m.username}>{m.full_name}</bdi>}</p>}
                <Message m={m} own={own} mark={mark === m.id} conv={conv} people={people} link={where} manage={where.manage ?? conv.manage} onReply={x => setReply({ m: x })} onDelete={setAsk} onSave={text => change(m, text)} onQuote={quote} />
              </Fragment>
            );
          })}
          {newer && <p className="chat-more"><button type="button" className="btn small" onClick={() => side(loadNewer)}>{t('chat_newer')}</button></p>}
        </div>
        {(news || !end) && <button type="button" className={'btn chat-jump' + (news ? ' primary' : '')} onClick={toEnd}>{t(news ? 'chat_jump_new' : 'chat_jump_end')}</button>}
      </div>
      {conv.closed ? <p className="notice chat-note">{errText({ code: conv.closed })}</p>
        : <Composer draftKey={`${user.id}:${field}:${id}`} name={name} people={people} reply={reply} onSend={send} />}
      {ask && <Confirm title={t('chat_delete_ask')} note={t('chat_delete_note') + (ask.user_id === user.id ? '' : ' ' + t('chat_delete_audit'))} action={t('chat_delete')} onClose={() => setAsk(null)}
        onConfirm={async () => { const m = await attempt(() => api.del(`${where.url}/messages/${ask.id}`), null); if (m) replace(m); setAsk(null); }} />}
    </>
  );
}
