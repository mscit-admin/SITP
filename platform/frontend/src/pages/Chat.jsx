import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Conversation from '../components/chat/Conversation.jsx';
import { ChannelForm, NewDirect } from '../components/chat/Dialogs.jsx';
import GroupDialog from '../components/chat/GroupDialog.jsx';
import NewChannel from '../components/chat/NewChannel.jsx';
import List from '../components/chat/List.jsx';
import { channelTitle, useOverview, useWide } from '../components/chat/shared.js';
import { Confirm, Loaded, Tag, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import '../styles/chat.css';

const idOf = v => (/^[1-9]\d{0,9}$/.test(v ?? '') ? Number(v) : null);

// Conversations: /chat (all of them) and /projects/:id/chat (p given: the channels of that project).
// Below it: c/:channelId, g/:groupId and d/:threadId, all with ?m=:messageId, and new?user=:id.
export default function Chat({ p }) {
  const { t, nm, errText } = useI18n(), { show } = useToast(), nav = useNavigate(), wide = useWide(), [params] = useSearchParams();
  const base = p ? `/projects/${p.id}/chat` : '/chat', path = useParams()['*'] ?? '';
  const state = useOverview(p ? p.url + '/channels' : '/chat');
  const [form, setForm] = useState(null);                                                      // { project?, channel? }: without a channel, a new one
  const [group, setGroup] = useState(null), [left, setLeft] = useState(null);                  // the dialog of a private channel: { id }; the one that is not there any more: { name, own }
  const [, type, num] = /^([cdg])\/(\d{1,10})$/.exec(path) ?? [], target = idOf(params.get('m'));
  // beside the list there is room for a conversation, so a project opens its general channel
  const general = p && wide && !path ? state.data?.projects[0]?.channels.find(c => c.is_general)?.id : null;
  const sel = type && !(p && type === 'd') ? { type, id: Number(num) } : general ? { type: 'c', id: general } : null;

  // an administrator has closed the conversations: not an error, and the next signal may open them again (useOverview)
  const closed = state.error?.status === 403;

  const frame = useRef(null);
  useLayoutEffect(() => {
    const el = frame.current, fit = () => el?.style.setProperty('--top', `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`);
    fit();
    const o = new ResizeObserver(fit);                                                          // the bar above may appear or wrap
    o.observe(document.querySelector('main.page') ?? document.body); o.observe(document.body);
    return () => o.disconnect();
  }, []);

  const openDirect = useCallback(id => nav(`/chat/d/${id}`, { replace: path === 'new' }), [nav, path]);
  const asked = !p && path === 'new' ? idOf(params.get('user')) : null, may = state.data?.may, shut = !p && path === 'new' && !asked && may?.direct === false;
  useEffect(() => { if (shut) { show(t('chat_no_new_direct'), true); nav('/chat', { replace: true }); } }, [shut]);         // eslint-disable-line react-hooks/exhaustive-deps
  const active = sel && sel.type + sel.id;
  useEffect(() => { if (active) setLeft(null); }, [active]);
  const names = useRef(new Map());                                                             // also of groups the list has already dropped
  for (const g of state.data?.groups ?? []) names.current.set(g.id, g.name);
  // removed, left, or no access any more; `own`: the person has just left it in the dialog
  const goBack = (id, own) => {
    setLeft(x => (x?.id === id && x.own ? x : { id, own, name: names.current.get(id) }));
    setGroup(null);
    if (sel?.type === 'g' && sel.id === id) nav(base, { replace: true });
    state.reload();
  };
  if (closed) return (
    <div className="chat shut" ref={frame}><section className="card empty" role="status">{!p && <h1>{t('chat')}</h1>}<p>{errText(state.error)}</p></section></div>
  );
  return (
    <div className={'chat' + (sel ? ' open' : '')} ref={frame}>
      <aside className="card chat-side">
        {!p && <h1>{t('chat')}</h1>}
        {left && <div className="notice chat-note" role="status">{left.own ? t('chat_group_left', { name: left.name ?? '' }) : left.name ? t('chat_group_gone', { name: left.name }) : t('chat_group_none')} <button type="button" className="btn small" onClick={() => setLeft(null)}>{t('close')}</button></div>}
        <Loaded state={state}>{data => <List data={data} base={base} single={!!p} active={sel} onNewChannel={project => setForm({ project })} onNewDirect={!p && may?.direct ? () => nav('/chat/new') : null} />}</Loaded>
      </aside>
      <section className="card chat-main" aria-label={t('chat')}>
        {!sel ? <p className="empty muted">{t('chat_pick')}</p>
          : sel.type === 'd' ? <Thread key={'d' + sel.id} id={sel.id} target={target} base={base} reload={state.reload} />
            : sel.type === 'g' ? state.data && <Private key={'g' + sel.id} id={sel.id} known={state.data.groups?.find(g => g.id === sel.id)} projects={state.data.projects} target={target} base={base} single={!!p} reload={state.reload} onOpen={() => setGroup({ id: sel.id })} onGone={() => goBack(sel.id)} />
            : state.data && <Channel key={'c' + sel.id} id={sel.id} target={target} base={base} single={!!p} data={state.data} reload={state.reload} onRename={setForm} />}
      </section>
      {form?.channel ? <ChannelForm {...form} onClose={() => setForm(null)} onDone={async () => { setForm(null); await state.reload(); }} />
        : form && state.data && <NewChannel projects={state.data.projects.filter(x => !x.archived).map(x => ({ id: x.id, name: nm(x), manage: x.manage }))} mayPrivate={may?.groups} project={form.project?.id ?? ''} fixed={!!form.project} onClose={() => setForm(null)} onDone={async ({ type, id }) => { setForm(null); await state.reload(); nav(`${base}/${type}/${id}`); }} />}
      {group && <GroupDialog base="/chat" id={group.id} onClose={() => setGroup(null)} onChanged={({ id, left: gone }) => {
        if (gone) return goBack(id, true);
        state.reload();
      }} />}
      {asked ? <StartDirect user={asked} onDone={openDirect} onFail={() => nav('/chat', { replace: true })} />
        : !p && path === 'new' && may?.direct && <NewDirect onClose={() => nav('/chat', { replace: true })} onDone={openDirect} />}
    </div>
  );
}

function StartDirect({ user, onDone, onFail }) {
  const { errText } = useI18n(), { show } = useToast();
  useEffect(() => { api.post('/chat/threads', { user_id: user }).then(r => onDone(r.id), e => { show(errText(e), true); onFail(); }); }, [user]);        // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function Head({ base, title, sub, url, conv, reload, children }) {        // post 'managers': an announcement channel
  const { t } = useI18n(), { attempt } = useToast();
  const mute = async () => { await attempt(() => api.put(url + '/mute', { muted: !conv.muted })); await Promise.all([conv.reload(), reload()]); };
  return (
    <div className="chat-head">
      <Link className="chat-back" to={base}>{t('chat_back')}</Link>
      <div className="chat-title"><h2>{title}</h2>{conv.post === 'managers' && <Tag kind="info">{t('chat_announcements')}</Tag>}<div className="muted small">{sub}</div></div>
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
    <Conversation where={{ url, key: { channel_id: id }, people: `/projects/${project.id}/channels/people`, code: project.code, projectId: project.id, manage: project.manage }} name={title} target={target}>{conv => (
      <Head base={base} url={url} conv={conv} reload={reload} title={<># <bdi>{title}</bdi></>} sub={single ? null : <Link to={`/projects/${project.id}`}><bdi>{nm(project)}</bdi></Link>}>
        {project.manage && !project.archived && (c.archived ? <button type="button" className="btn small" onClick={() => act('restore', conv)}>{t('restore')}</button>
          : <><button type="button" className="btn small" onClick={() => onRename({ project, channel: c })}>{t('chat_rename')}</button>{!c.is_general && <button type="button" className="btn small" onClick={() => setAsk(true)}>{t('archive')}</button>}</>)}
        {ask && <Confirm title={t('chat_archive_ask', { name: '\u2068' + title + '\u2069' })} note={t('chat_archive_note')} action={t('archive')} onClose={() => setAsk(false)} onConfirm={() => act('archive', conv)} />}
      </Head>
    )}</Conversation>
  );
}

function Private({ id, known, projects, target, base, single, reload, onOpen, onGone }) {
  const { t, nm } = useI18n(), url = `/chat/groups/${id}`, [name, setName] = useState(''), project = projects.find(x => x.id === known?.project_id);
  return (
    <Conversation where={{ url, key: { group_id: id }, people: url, code: project?.code, projectId: project?.id }} name={name || known?.name || ''} target={target} onGone={onGone}>{conv => (
      <Head base={base} url={url} conv={conv} reload={reload} title={<Known name={conv.name} onName={setName} />} sub={<>{!single && project && <><Link to={`/projects/${project.id}`}><bdi>{nm(project)}</bdi></Link> · </>}{t('chat_group_private')}</>}>
        <button type="button" className="btn small" onClick={onOpen}>{t(conv.manage ? 'chat_group_manage' : 'members')}</button>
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
