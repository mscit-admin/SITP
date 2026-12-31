import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChannelForm } from '../../../components/chat/Dialogs.jsx';
import GroupDialog from '../../../components/chat/GroupDialog.jsx';
import NewChannel from '../../../components/chat/NewChannel.jsx';
import { channelTitle, useOverview } from '../../../components/chat/shared.js';
import { Check, Confirm, Filter, Loaded, Tag, useToast } from '../../../components/ui.jsx';
import { useI18n } from '../../../i18n/index.jsx';
import { api } from '../../../lib/api.js';
import { finder, iso } from './shared.js';

const url = c => `/projects/${c.project_id}/channels/${c.id}`;

// Public and private channels in one list. Public ones are changed through the routes of their project, which are closed
// while conversations are turned off; private ones are managed in their dialog.
export default function Channels({ settings }) {
  const { t, nm, time, lang } = useI18n(), { attempt, show } = useToast(), pub = useOverview('/chat-admin/channels'), priv = useOverview('/chat-admin/groups');
  const [q, setQ] = useState(''), [project, setProject] = useState(''), [kind, setKind] = useState(''), [all, setAll] = useState(false), [form, setForm] = useState(null), [ask, setAsk] = useState(null);
  const found = finder(q), on = settings.enabled, old = c => c.archived || c.project_archived;
  const reload = () => Promise.all([pub.reload(), priv.reload()]), run = async fn => { await attempt(fn); setAsk(null); await reload(); };
  const saved = async () => { setForm(null); show(t('saved')); await reload(); };
  const state = { data: pub.data && priv.data && [...pub.data.channels.map(c => ({ ...c, kind: 'public' })), ...priv.data.groups.map(g => ({ ...g, kind: 'private' }))], error: pub.error ?? priv.error, reload };
  const projects = [...new Map((pub.data?.channels ?? []).map(c => [c.project_id, { id: c.project_id, code: c.code, name_ar: c.name_ar, name_en: c.name_en, archived: c.project_archived }])).values()];      // each has at least its general channel
  const named = p => `${iso(nm(p))} (${iso(p.code)})`;
  return (
    <>
      <p className="muted">{t('cadm_private_intro')}</p>
      {!on && <p className="notice">{t('cadm_channels_off')}</p>}
      <div className="toolbar"><input type="search" className="cadm-search" aria-label={t('cadm_search_channels')} placeholder={t('cadm_search_channels')} value={q} onChange={e => setQ(e.target.value)} />
        <Filter label={t('chat_kind')} value={kind} onChange={setKind} options={['public', 'private'].map(k => [k, t('chat_kind_' + k)])} />
        <Filter label={t('project')} value={project} onChange={setProject} options={[...projects.map(p => [p.id, named(p)]), ['none', t('chat_no_project')]]} />
        <button type="button" className="btn primary" onClick={() => setForm({})}>{t('chat_new_channel')}</button></div>
      <Loaded state={state}>{channels => {
        const match = channels.filter(c => found(channelTitle(t, c), c.name_ar, c.name_en, c.code, ...(c.owners ?? [])) && (!kind || c.kind === kind) && (!project || (project === 'none' ? !c.project_id : c.project_id === Number(project))));
        const hidden = match.filter(old).length, list = (all ? match : match.filter(c => !old(c))).sort((a, b) => old(a) - old(b) || !a.project_id - !b.project_id || (a.code ?? '').localeCompare(b.code ?? '') || !!b.is_general - !!a.is_general || channelTitle(t, a).localeCompare(channelTitle(t, b), lang));
        return <>
          {hidden > 0 && <Check label={t('cadm_show_archived', { n: hidden })} value={all} onChange={setAll} />}
          {!list.length ? <p className="empty muted">{t('cadm_no_channels')}</p> : <div className="table-wrap"><table className="cadm">
            <thead><tr><th>{t('cadm_channel')}</th><th>{t('project')}</th><th>{t('field_members')}</th><th>{t('field_post')}</th><th>{t('cadm_messages')}</th><th>{t('cadm_last')}</th><th>{t('actions')}</th></tr></thead>
            <tbody>{list.map(c => {
              const title = channelTitle(t, c), open = c.kind === 'public', may = open && on && !c.project_archived;
              return (
                <tr key={c.kind + c.id}><td><strong>{open && '# '}<bdi>{title}</bdi></strong> <Tag kind={open ? '' : 'info'}>{t('chat_kind_' + c.kind)}</Tag> {c.archived && <Tag>{t('archived')}</Tag>}{open && on && <div><Link className="small" to={'/chat/c/' + c.id} aria-label={`${t('cadm_open')}: ${title}`}>{t('cadm_open')}</Link></div>}</td>
                  <td data-label={t('project')}>{c.project_id ? <span><Link to={'/projects/' + c.project_id}><bdi>{nm(c)}</bdi></Link> <bdi className="code">{c.code}</bdi>{c.project_archived && <div className="muted small">{t('cadm_project_archived')}</div>}</span> : <span className="muted">{t('chat_no_project')}</span>}</td>
                  <td data-label={t('field_members')}>{open ? t('cadm_all_members') : <span><span className="num">{c.members}</span>{c.owners.length > 0 && <div className="muted small">{t('grp_owner')}: {c.owners.map((o, i) => <span key={i}>{i > 0 && (lang === 'ar' ? '، ' : ', ')}<bdi>{o}</bdi></span>)}</div>}</span>}</td>
                  <td data-label={t('field_post')}>{may && !c.archived ? <select aria-label={`${t('field_post')}: ${title}، ${nm(c)}`} value={c.post} onChange={e => { const post = e.target.value; run(() => api.patch(url(c), { post })); }}>{['all', 'managers'].map(v => <option key={v} value={v}>{t('post_channel_' + v)}</option>)}</select> : t(`post_${open ? 'channel' : 'chat_group'}_${c.post}`)}</td>
                  <td data-label={t('cadm_messages')} className="num">{c.messages}</td><td data-label={t('cadm_last')} className="nowrap">{time(c.last_at)}</td>
                  <td className={!open || (may && !c.is_general) ? undefined : 'cadm-none'}>{!open ? <button type="button" className="btn small" aria-label={`${t('cadm_manage')}: ${title}`} onClick={() => setForm({ private: c.id })}>{t('cadm_manage')}</button>
                    : may && !c.is_general && <span className="row">{c.archived ? <button type="button" className="btn small" onClick={() => run(() => api.post(url(c) + '/restore'))}>{t('restore')}</button>
                      : <><button type="button" className="btn small" onClick={() => setForm({ public: c })}>{t('edit')}</button><button type="button" className="btn small" onClick={() => setAsk(c)}>{t('archive')}</button></>}</span>}</td></tr>
              );
            })}</tbody>
          </table></div>}
          <p className="muted small cadm-count" role="status">{t('cadm_shown', { n: list.length, total: channels.length })}</p></>;
      }}</Loaded>
      {form?.private ? <GroupDialog base="/chat-admin" id={form.private} onClose={() => setForm(null)} onChanged={reload} />
        : form?.public ? <ChannelForm project={{ id: form.public.project_id }} channel={form.public} onClose={() => setForm(null)} onDone={saved} />
          : form && <NewChannel base="/chat-admin" mayPrivate projects={projects.filter(p => !p.archived).map(p => ({ id: p.id, name: named(p), manage: on }))} project={project === 'none' ? '' : project} onClose={() => setForm(null)} onDone={saved} />}
      {ask && <Confirm title={t('chat_archive_ask', { name: iso(ask.name) })} note={t('chat_archive_note')} action={t('archive')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.post(url(ask) + '/archive'))} />}
    </>
  );
}
