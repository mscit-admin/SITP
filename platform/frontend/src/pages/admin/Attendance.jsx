import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Form, Input, Loaded, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { personFinder } from '../../lib/people.js';
import { useSession } from '../../lib/session.jsx';
import '../../styles/attendance.css';

export default function AttendancePage() {
  const { t } = useI18n(), state = useLoad(() => api.get('/attendance/settings'), []);
  return (
    <>
      <div className="head"><h1>{t('adm_attendance')}</h1></div>
      <Loaded state={state}>{d => <div className="at-page"><Settings d={d} reload={state.reload} /><People people={d.people} reload={state.reload} /></div>}</Loaded>
    </>
  );
}

function Settings({ d, reload }) {
  const { t, day } = useI18n(), { show } = useToast(), { refresh } = useSession(), { since, ...stored } = d.settings;
  const [f, set] = useState(stored), on = k => v => set({ ...f, [k]: v });
  return (
    <section className="card narrow"><h2>{t('at_set')}</h2>
      <Form onSubmit={async () => { await api.patch('/attendance/settings', { ...f, grace: Number(f.grace), annual_days: Number(f.annual_days) }); show(t('saved')); await Promise.all([reload(), refresh()]); }}>
        <Check label={t('at_enabled')} value={f.enabled} onChange={on('enabled')} /><p className="muted small">{t('at_enabled_d')}</p>
        {stored.enabled && <p className="notice good">{t('at_since', { day: day(since) })}</p>}
        <Check label={t('at_by_sign_in')} value={f.by_sign_in} onChange={on('by_sign_in')} /><p className="muted small">{t('at_by_sign_in_d')}</p>
        <div className="two-col tight"><Input label={t('at_day_start')} type="time" required value={f.day_start} onChange={on('day_start')} /><Input label={t('at_day_end')} type="time" required value={f.day_end} onChange={on('day_end')} />
          <Input label={t('at_grace')} type="number" min={0} max={240} step={1} required value={f.grace} onChange={on('grace')} /></div>
        <Input label={t('at_annual')} hint={t('at_annual_d')} type="number" min={0} max={366} step={1} required value={f.annual_days} onChange={on('annual_days')} />
        <p className="muted small">{t('at_sessions', { idle: d.sessions.idle_minutes, hours: d.sessions.session_hours })} <Link to="/admin/security">{t('adm_security')}</Link>.</p>
      </Form></section>
  );
}

const LISTS = { out: p => !p.followed, no_manager: p => p.followed && !p.manager, all: () => true };
function People({ people, reload }) {
  const { t } = useI18n(), { attempt } = useToast(), [list, setList] = useState('out'), [q, setQ] = useState(''), found = personFinder(q);
  const shown = people.filter(p => (q.trim() || LISTS[list](p)) && found(p));
  const follow = async (p, followed) => { await attempt(() => api.patch('/attendance/settings/people/' + p.id, { followed })); reload(); };
  return (
    <section><h2>{t('at_people')}</h2><p className="muted">{t('at_people_d')}</p>
      <div className="toolbar"><select aria-label={t('at_show')} value={q.trim() ? 'all' : list} onChange={e => { setList(e.target.value); setQ(''); }}>{[['out', 'at_out_list'], ['no_manager', 'at_no_manager'], ['all', 'at_everyone']].map(([k, l]) => <option key={k} value={k}>{t(l)} ({people.filter(LISTS[k]).length})</option>)}</select>
        <input type="search" aria-label={t('search_users')} placeholder={t('search_users')} value={q} onChange={e => setQ(e.target.value)} /></div>
      {list === 'no_manager' && !q.trim() && <p className="muted small">{t('at_no_manager_d')}</p>}
      {shown.length ? <div className="table-wrap"><table><thead><tr><th>{t('full_name')}</th><th>{t('at_state')}</th><th>{t('manager_id')}</th><th>{t('actions')}</th></tr></thead>
        <tbody>{shown.map(p => <tr key={p.id}><td><Link to={'/admin/users/' + p.id}>{p.full_name}</Link>{p.is_system_admin && <div className="muted small">{t('system_admin')}</div>}</td><td><Tag kind={p.followed ? 'good' : ''}>{t(p.followed ? 'at_followed' : 'at_out_list')}</Tag>{p.chosen !== null && <div className="muted small">{t('at_chosen')}</div>}</td>
          <td>{p.manager ?? '—'}</td><td><button className="btn small" aria-label={`${t(p.followed ? 'at_leave_out' : 'at_follow')}: ${p.full_name}`} onClick={() => follow(p, !p.followed)}>{t(p.followed ? 'at_leave_out' : 'at_follow')}</button></td></tr>)}</tbody></table></div> : <p className="muted">{t('no_users_found')}</p>}
    </section>
  );
}
