import { useState } from 'react';
import { Link } from 'react-router-dom';
import { channelTitle, useOverview } from '../../../components/chat/shared.js';
import { Check, Confirm, Dialog, Filter, Form, Input, Loaded, Select, Tag, useToast } from '../../../components/ui.jsx';
import { useI18n } from '../../../i18n/index.jsx';
import { api } from '../../../lib/api.js';
import { finder, iso } from './shared.js';

const url = c => `/projects/${c.project_id}/channels/${c.id}`;

// The changes go through the routes of the project, which are closed while conversations are turned off.
export default function Channels({ settings }) {
  const { t, nm, time } = useI18n(), { attempt, show } = useToast(), state = useOverview('/chat-admin/channels');
  const [q, setQ] = useState(''), [project, setProject] = useState(''), [all, setAll] = useState(false), [form, setForm] = useState(null), [ask, setAsk] = useState(null);
  const found = finder(q), on = settings.enabled, old = c => c.archived || c.project_archived;
  const run = async fn => { await attempt(fn); setAsk(null); await state.reload(); };
  const projects = [...new Map((state.data?.channels ?? []).map(c => [c.project_id, { id: c.project_id, code: c.code, name_ar: c.name_ar, name_en: c.name_en, archived: c.project_archived }])).values()];      // each has at least its general channel
  const named = p => `${iso(nm(p))} (${iso(p.code)})`, open = projects.filter(p => !p.archived);
  return (
    <>
      {!on && <p className="notice">{t('cadm_channels_off')}</p>}
      <div className="toolbar"><input type="search" className="cadm-search" aria-label={t('cadm_search_channels')} placeholder={t('cadm_search_channels')} value={q} onChange={e => setQ(e.target.value)} />
        <Filter label={t('project')} value={project} onChange={setProject} options={projects.map(p => [p.id, named(p)])} />
        <button type="button" className="btn primary" disabled={!on || !open.length} title={state.data && !open.length ? t('cadm_no_projects') : undefined} onClick={() => setForm({})}>{t('chat_new_channel')}</button></div>
      <Loaded state={state}>{({ channels }) => {
        const match = channels.filter(c => found(channelTitle(t, c), c.name_ar, c.name_en, c.code) && (!project || c.project_id === Number(project))), hidden = match.filter(old).length, list = all ? match : match.filter(c => !old(c));
        return <>
          {hidden > 0 && <Check label={t('cadm_show_archived', { n: hidden })} value={all} onChange={setAll} />}
          {!list.length ? <p className="empty muted">{t('cadm_no_channels')}</p> : <div className="table-wrap"><table className="cadm">
            <thead><tr><th>{t('cadm_channel')}</th><th>{t('project')}</th><th>{t('field_post')}</th><th>{t('cadm_messages')}</th><th>{t('cadm_last')}</th><th>{t('actions')}</th></tr></thead>
            <tbody>{list.map(c => {
              const title = channelTitle(t, c), may = on && !c.project_archived;
              return (
                <tr key={c.id}><td><strong># <bdi>{title}</bdi></strong> {c.archived && <Tag>{t('archived')}</Tag>}{on && <div><Link className="small" to={'/chat/c/' + c.id} aria-label={`${t('cadm_open')}: ${title}`}>{t('cadm_open')}</Link></div>}</td>
                  <td data-label={t('project')}><span><Link to={'/projects/' + c.project_id}><bdi>{nm(c)}</bdi></Link> <bdi className="code">{c.code}</bdi>{c.project_archived && <div className="muted small">{t('cadm_project_archived')}</div>}</span></td>
                  <td data-label={t('field_post')}>{may && !c.archived ? <select aria-label={`${t('field_post')}: ${title}، ${nm(c)}`} value={c.post} onChange={e => { const post = e.target.value; run(() => api.patch(url(c), { post })); }}>{['all', 'managers'].map(v => <option key={v} value={v}>{t('post_channel_' + v)}</option>)}</select> : t('post_channel_' + c.post)}</td>
                  <td data-label={t('cadm_messages')} className="num">{c.messages}</td><td data-label={t('cadm_last')} className="nowrap">{time(c.last_at)}</td>
                  <td className={may && !c.is_general ? undefined : 'cadm-none'}>{may && !c.is_general && <span className="row">{c.archived ? <button type="button" className="btn small" onClick={() => run(() => api.post(url(c) + '/restore'))}>{t('restore')}</button>
                    : <><button type="button" className="btn small" onClick={() => setForm(c)}>{t('chat_rename')}</button><button type="button" className="btn small" onClick={() => setAsk(c)}>{t('archive')}</button></>}</span>}</td></tr>
              );
            })}</tbody>
          </table></div>}
          <p className="muted small cadm-count" role="status">{t('cadm_shown', { n: list.length, total: channels.length })}</p></>;
      }}</Loaded>
      {form && <ChannelForm channel={form.id ? form : null} projects={open.map(p => [p.id, named(p)])} first={project} onClose={() => setForm(null)} onDone={async () => { setForm(null); show(t('saved')); await state.reload(); }} />}
      {ask && <Confirm title={t('chat_archive_ask', { name: iso(ask.name) })} note={t('chat_archive_note')} action={t('archive')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.post(url(ask) + '/archive'))} />}
    </>
  );
}

function ChannelForm({ channel, projects, first, onClose, onDone }) {
  const { t } = useI18n(), [name, setName] = useState(channel?.name ?? ''), [project, setProject] = useState(projects.some(([id]) => String(id) === first) ? first : '');
  return (
    <Dialog title={channel ? t('cadm_channel_rename', { name: iso(channel.name) }) : t('chat_new_channel')} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => { await (channel ? api.patch(url(channel), { name }) : api.post(`/projects/${project}/channels`, { name })); await onDone(); }}>
        {!channel && <Select label={t('project')} required value={project} onChange={setProject} options={[['', t('choose_project')], ...projects]} />}
        <Input label={t('chat_channel_name')} hint={channel ? undefined : t('chat_channel_hint')} required autoFocus={!!channel} maxLength={80} value={name} onChange={setName} />
      </Form>
    </Dialog>
  );
}
