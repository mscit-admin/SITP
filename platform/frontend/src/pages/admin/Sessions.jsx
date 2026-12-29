import { Fragment, useState } from 'react';
import { Confirm, Loaded, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { useSession } from '../../lib/session.jsx';
import '../../styles/admin-security.css';

export function Device({ s }) {
  const { t } = useI18n();
  return <>{s.device ? <bdi>{s.device}</bdi> : t('ses_unknown')} {s.current && <Tag kind="good">{t('ses_this')}</Tag>} {s.pending && <Tag kind="warn">{t('ses_pending')}</Tag>}</>;
}

export default function Sessions() {
  const { t, time } = useI18n(), { show, attempt } = useToast(), me = useSession().user;
  const state = useLoad(() => api.get('/security/sessions'), []);
  const [find, setFind] = useState(''), [ask, setAsk] = useState(null);          // ask: { url, note, title }
  const end = async url => {
    const r = await attempt(() => api.del(url), null);
    if (r) show(t('ses_ended', { n: r.ended ?? 1 }));
    setAsk(null); state.reload();
  };
  return (
    <>
      <div className="head"><h1>{t('adm_sessions')}</h1><button className="btn" onClick={state.reload}>{t('ses_refresh')}</button></div>
      <p className="muted">{t('ses_note')}</p>
      <Loaded state={state}>{({ sessions }) => {
        const users = [...new Set(sessions.map(s => s.user_id))].map(id => sessions.filter(s => s.user_id === id));
        const wanted = find.trim().toLowerCase(), shown = users.filter(([s]) => `${s.full_name} ${s.username}`.toLowerCase().includes(wanted));
        return (
          <>
            <div className="toolbar"><input type="search" aria-label={t('search')} placeholder={t('search')} value={find} onChange={e => setFind(e.target.value)} />
              <span className="muted">{t('ses_count', { n: sessions.length, u: users.length })}</span>
              {sessions.length > 1 && <button className="btn push" onClick={() => setAsk({ url: '/security/sessions', title: t('ses_end_all'), note: t('ses_end_all_ask') })}>{t('ses_end_all')}</button>}</div>
            {!shown.length ? <p className="empty muted">{t('no_matches')}</p> : <div className="table-wrap"><table className="ses-table">
              <thead><tr><th>{t('ses_device')}</th><th>{t('ses_address')}</th><th>{t('ses_last')}</th><th>{t('ses_start')}</th><th>{t('actions')}</th></tr></thead>
              <tbody>{shown.map(list => { const [u] = list, mine = u.user_id === me.id, others = list.filter(s => !s.current).length; return (
                <Fragment key={u.user_id}>
                  <tr className="ses-user"><td colSpan={4}><strong>{u.full_name}</strong> <bdi className="muted">{u.username}</bdi></td>
                    <td>{list.length > 1 && others > 0 && <button className="btn small nowrap" onClick={() => setAsk({ url: '/security/sessions/user/' + u.user_id, title: mine ? t('ses_end_others') : t('ses_end_user', { n: others }), note: t(mine ? 'ses_end_user_ask_me' : 'ses_end_user_ask', { name: u.full_name }) })}>{mine ? t('ses_end_others') : t('ses_end_user', { n: others })}</button>}</td></tr>
                  {list.map(s => <tr key={s.ref}><td><Device s={s} /></td><td data-label={t('ses_address')}><bdi>{s.ip}</bdi></td><td className="nowrap" data-label={t('ses_last')}>{time(s.last_seen_at)}</td><td className="nowrap" data-label={t('ses_start')}>{time(s.created_at)}</td>
                    <td>{!s.current && <button className="btn small" aria-label={t('ses_end_label', { name: u.full_name, device: s.device ?? t('ses_unknown') })} onClick={() => end('/security/sessions/' + s.ref)}>{t('ses_end')}</button>}</td></tr>)}
                </Fragment>); })}</tbody>
            </table></div>}
          </>
        );
      }}</Loaded>
      {ask && <Confirm title={ask.title} note={ask.note} action={t('confirm')} onClose={() => setAsk(null)} onConfirm={() => end(ask.url)} />}
    </>
  );
}
