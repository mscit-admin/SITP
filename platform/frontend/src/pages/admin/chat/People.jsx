import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useOverview } from '../../../components/chat/shared.js';
import { Check, Confirm, Filter, Loaded, Tag, useToast } from '../../../components/ui.jsx';
import { useI18n } from '../../../i18n/index.jsx';
import { api } from '../../../lib/api.js';
import { personFinder } from '../../../lib/people.js';
import { iso } from './shared.js';

const ACCESS = ['normal', 'read', 'blocked'];
const SHOW = { limited: u => u.access !== 'normal' || !u.direct, read: u => u.access === 'read', blocked: u => u.access === 'blocked' };

export default function People({ settings }) {
  const { t } = useI18n(), { attempt } = useToast(), state = useOverview('/chat-admin/users');
  const [q, setQ] = useState(''), [show, setShow] = useState(''), [ask, setAsk] = useState(null), found = personFinder(q);
  const change = async (u, f) => { await attempt(() => api.patch('/chat-admin/users/' + u.id, f)); setAsk(null); await state.reload(); };
  // the rules for one person count for nothing here, so they are not among the limited ones either
  const bound = u => !u.is_system_admin && u.takes_part;
  return (
    <>
      <p className="muted">{t('cadm_users_intro')}</p>
      {!settings.direct && <p className="notice">{t('cadm_direct_all_off')}</p>}
      <div className="toolbar"><input type="search" className="cadm-search" aria-label={t('cadm_search_users')} placeholder={t('cadm_search_users')} value={q} onChange={e => setQ(e.target.value)} />
        <Filter label={t('cadm_state')} value={show} onChange={setShow} options={[['limited', t('cadm_limited')], ['read', t('chat_access_read')], ['blocked', t('chat_access_blocked')]]} /></div>
      <Loaded state={state}>{({ users }) => {
        const list = users.filter(u => found(u) && (!show || (bound(u) && SHOW[show](u))));
        return <>
          {!list.length ? <p className="empty muted">{t('no_users_found')}</p> : <div className="table-wrap"><table className="cadm">
            <thead><tr><th>{t('full_name')}</th><th>{t('cadm_access')}</th><th>{t('field_direct')}</th><th>{t('cadm_in_groups')}</th></tr></thead>
            <tbody>{list.map(u => (
              <tr key={u.id}><td><Link to={'/admin/users/' + u.id}><bdi>{u.full_name}</bdi></Link> {u.is_system_admin && <Tag kind="info">{t('system_admin')}</Tag>}<div className="muted small"><bdi>{u.username}</bdi></div></td>
                {bound(u) ? <>
                  <td data-label={t('cadm_access')}><select className={u.access === 'normal' ? undefined : 'cadm-' + u.access} aria-label={`${t('cadm_access')}: ${u.full_name}`} value={u.access} onChange={e => (e.target.value === 'blocked' ? setAsk(u) : change(u, { access: e.target.value }))}>{ACCESS.map(a => <option key={a} value={a}>{t('chat_access_' + a)}</option>)}</select></td>
                  <td data-label={t('field_direct')}><Check label={t('cadm_direct_one')} aria-label={`${t('field_direct')}: ${u.full_name}`} disabled={u.access === 'blocked'} value={u.direct} onChange={v => change(u, { direct: v })} /></td></>
                  : <td colSpan={2} className="muted small">{t(u.is_system_admin ? 'cadm_admin_free' : 'cadm_no_part')}</td>}
                <td data-label={t('cadm_in_groups')} className="num">{u.groups}</td></tr>
            ))}</tbody>
          </table></div>}
          <p className="muted small cadm-count" role="status">{t('cadm_shown', { n: list.length, total: users.length })}</p></>;
      }}</Loaded>
      {ask && <Confirm title={t('cadm_block_ask', { name: iso(ask.full_name) })} note={t('cadm_block_note')} action={t('cadm_block')} onClose={() => setAsk(null)} onConfirm={() => change(ask, { access: 'blocked' })} />}
    </>
  );
}
