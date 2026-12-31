import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Conversation from '../components/chat/Conversation.jsx';
import { ChannelForm, NewDirect } from '../components/chat/Dialogs.jsx';
import List from '../components/chat/List.jsx';
import { channelTitle, useOverview, useWide } from '../components/chat/shared.js';
import { Confirm, Loaded, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import '../styles/chat.css';

const idOf = v => (/^[1-9]\d{0,9}$/.test(v ?? '') ? Number(v) : null);

// Conversations: /chat (all of them) and /projects/:id/chat (p given: the channels of that project).
// Below it: c/:channelId and d/:threadId, both with ?m=:messageId, and new?user=:id.
export default function Chat({ p }) {
  const { t } = useI18n(), nav = useNavigate(), wide = useWide(), [params] = useSearchParams();
  const base = p ? `/projects/${p.id}/chat` : '/chat', path = useParams()['*'] ?? '';
  const state = useOverview(p ? p.url + '/channels' : '/chat');
  const [form, setForm] = useState(null);                                                      // { project, channel? }
  const [, type, num] = /^([cd])\/(\d{1,10})$/.exec(path) ?? [], target = idOf(params.get('m'));
  // beside the list there is room for a conversation, so a project opens its general channel
  const general = p && wide && !path ? state.data?.projects[0]?.channels.find(c => c.is_general)?.id : null;
  const sel = type && !(p && type === 'd') ? { type, id: Number(num) } : general ? { type: 'c', id: general } : null;

  const frame = useRef(null);
  useLayoutEffect(() => {
    const el = frame.current, fit = () => el?.style.setProperty('--top', `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`);
    fit();
    const o = new ResizeObserver(fit);                                                          // the bar above may appear or wrap
    o.observe(document.querySelector('main.page') ?? document.body); o.observe(document.body);
    return () => o.disconnect();
  }, []);

  const openDirect = useCallback(id => nav(`/chat/d/${id}`, { replace: path === 'new' }), [nav, path]);
  const asked = !p && path === 'new' ? idOf(params.get('user')) : null;
  return (
    <div className={'chat' + (sel ? ' open' : '')} ref={frame}>
      <aside className="card chat-side">
        {!p && <h1>{t('chat')}</h1>}
        <Loaded state={state}>{data => <List data={data} base={base} single={!!p} active={sel} onNewChannel={project => setForm({ project })} onNewDirect={p ? null : () => nav('/chat/new')} />}</Loaded>
      </aside>
      <section className="card chat-main" aria-label={t('chat')}>
        {!sel ? <p className="empty muted">{t('chat_pick')}</p>
          : sel.type === 'd' ? <Thread key={'d' + sel.id} id={sel.id} target={target} base={base} reload={state.reload} />
            : state.data && <Channel key={'c' + sel.id} id={sel.id} target={target} base={base} single={!!p} data={state.data} reload={state.reload} onRename={setForm} />}
      </section>
      {form && <ChannelForm {...form} onClose={() => setForm(null)} onDone={async c => { const made = !form.channel; setForm(null); await state.reload(); if (made) nav(`${base}/c/${c.id}`); }} />}
      {asked ? <StartDirect user={asked} onDone={openDirect} onFail={() => nav('/chat', { replace: true })} />
        : !p && path === 'new' && <NewDirect onClose={() => nav('/chat', { replace: true })} onDone={openDirect} />}
    </div>
  );
}

function StartDirect({ user, onDone, onFail }) {
  const { errText } = useI18n(), { show } = useToast();
  useEffect(() => { api.post('/chat/threads', { user_id: user }).then(r => onDone(r.id), e => { show(errText(e), true); onFail(); }); }, [user]);        // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function Head({ base, title, sub, url, conv, reload, children }) {
  const { t } = useI18n(), { attempt } = useToast();
  const mute = async () => { await attempt(() => api.put(url + '/mute', { muted: !conv.muted })); await Promise.all([conv.reload(), reload()]); };
  return (
    <div className="chat-head">
      <Link className="chat-back" to={base}>{t('chat_back')}</Link>
      <div className="chat-title"><h2>{title}</h2><div className="muted small">{sub}</div></div>
      <div className="row"><button type="button" className="btn small" onClick={mute}>{t(conv.muted ? 'chat_unmute' : 'chat_mute')}</button>{children}</div>
    </div>
  );
}

function Channel({ id, target, base, single, data, reload, onRename }) {
  const { t, nm } = useI18n(), { attempt } = useToast(), [ask, setAsk] = useState(false);
  const project = data.projects.find(x => x.channels.some(c => c.id === id)), c = project?.channels.find(x => x.id === id);
  if (!c) return <div className="empty" role="alert"><p>{t('chat_no_access')}</p><Link to={base}>{t('chat_back')}</Link></div>;
  const url = `/projects/${project.id}/channels/${id}`, title = channelTitle(t, c);
  const act = async (action, conv) => { await attempt(() => api.post(`${url}/${action}`)); setAsk(false); await Promise.all([conv.reload(), reload()]); };
  return (
    <Conversation where={{ url, key: { channel_id: id }, code: project.code, projectId: project.id, manage: project.manage }} name={title} target={target}>{conv => (
      <Head base={base} url={url} conv={conv} reload={reload} title={<># <bdi>{title}</bdi></>} sub={single ? null : <Link to={`/projects/${project.id}`}><bdi>{nm(project)}</bdi></Link>}>
        {project.manage && !project.archived && !c.is_general && (c.archived ? <button type="button" className="btn small" onClick={() => act('restore', conv)}>{t('restore')}</button>
          : <><button type="button" className="btn small" onClick={() => onRename({ project, channel: c })}>{t('chat_rename')}</button><button type="button" className="btn small" onClick={() => setAsk(true)}>{t('archive')}</button></>)}
        {ask && <Confirm title={t('chat_archive_ask', { name: '\u2068' + title + '\u2069' })} note={t('chat_archive_note')} action={t('archive')} onClose={() => setAsk(false)} onConfirm={() => act('archive', conv)} />}
      </Head>
    )}</Conversation>
  );
}

function Thread({ id, target, base, reload }) {
  const { t } = useI18n(), url = `/chat/threads/${id}`, [name, setName] = useState('');
  return (
    <Conversation where={{ url, key: { thread_id: id }, manage: false }} name={name} target={target}>{conv => (
      <Head base={base} url={url} conv={conv} reload={reload} title={<Known name={conv.full_name} onName={setName} />} sub={<><bdi>@{conv.username}</bdi> · {t('chat_private')}</>} />
    )}</Conversation>
  );
}
// The name comes with the messages; the labels around them need it too.
function Known({ name, onName }) {
  useEffect(() => onName(name), [name, onName]);
  return <bdi>{name}</bdi>;
}
