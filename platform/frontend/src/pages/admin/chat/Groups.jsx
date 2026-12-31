import { useState } from 'react';
import GroupDialog from '../../../components/chat/GroupDialog.jsx';
import { useOverview } from '../../../components/chat/shared.js';
import { Check, Loaded, Tag, useToast } from '../../../components/ui.jsx';
import { useI18n } from '../../../i18n/index.jsx';
import { finder } from './shared.js';

export default function Groups() {
  const { t, lang, time } = useI18n(), { show } = useToast(), state = useOverview('/chat-admin/groups');
  const [q, setQ] = useState(''), [all, setAll] = useState(false), [open, setOpen] = useState(null), found = finder(q);       // open: { id? }
  return (
    <>
      <p className="muted">{t('cadm_groups_intro')}</p>
      <div className="toolbar"><input type="search" className="cadm-search" aria-label={t('cadm_search_groups')} placeholder={t('cadm_search_groups')} value={q} onChange={e => setQ(e.target.value)} />
        <button type="button" className="btn primary" onClick={() => setOpen({})}>{t('grp_new')}</button></div>
      <Loaded state={state}>{({ groups }) => {
        const match = groups.filter(g => found(g.name, ...g.owners)), hidden = match.filter(g => g.archived).length, list = all ? match : match.filter(g => !g.archived);
        return <>
          {hidden > 0 && <Check label={t('cadm_show_archived', { n: hidden })} value={all} onChange={setAll} />}
          {!list.length ? <p className="empty muted">{t(groups.length ? 'cadm_no_groups' : 'cadm_none_yet')}</p> : <div className="table-wrap"><table className="cadm">
            <thead><tr><th>{t('cadm_group')}</th><th>{t('cadm_owners')}</th><th>{t('field_members')}</th><th>{t('field_post')}</th><th>{t('cadm_messages')}</th><th>{t('cadm_last')}</th><th>{t('actions')}</th></tr></thead>
            <tbody>{list.map(g => (
              <tr key={g.id}><td><strong><bdi>{g.name}</bdi></strong> {g.archived && <Tag>{t('archived')}</Tag>}</td>
                <td data-label={t('cadm_owners')}><span>{g.owners.length ? g.owners.map((o, i) => <span key={i}>{i > 0 && (lang === 'ar' ? '، ' : ', ')}<bdi>{o}</bdi></span>) : t('cadm_none_at_all')}</span></td>
                <td data-label={t('field_members')} className="num">{g.members}</td><td data-label={t('field_post')}>{t('post_chat_group_' + g.post)}</td>
                <td data-label={t('cadm_messages')} className="num">{g.messages}</td><td data-label={t('cadm_last')} className="nowrap">{time(g.last_at)}</td>
                <td><button type="button" className="btn small" aria-label={`${t('cadm_manage')}: ${g.name}`} onClick={() => setOpen({ id: g.id })}>{t('cadm_manage')}</button></td></tr>
            ))}</tbody>
          </table></div>}
          <p className="muted small cadm-count" role="status">{t('cadm_shown', { n: list.length, total: groups.length })}</p></>;
      }}</Loaded>
      {open && <GroupDialog base="/chat-admin" id={open.id} onClose={() => setOpen(null)} onChanged={() => { if (!open.id) show(t('saved')); state.reload(); }} />}
    </>
  );
}
