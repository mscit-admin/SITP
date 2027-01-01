import { useEffect, useState } from 'react';
import { useAway } from '../components/Away.jsx';
import Invite, { RoleCan } from '../components/Invite.jsx';
import { AgreedDays, sameWeek, useWeek } from '../components/WorkingDays.jsx';
import { Confirm, Dialog, Form, Input, Loaded, Select, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

const ROLES = ['manager', 'member', 'observer', 'client'];

export default function Members({ p }) {
  const { t, day } = useI18n(), { attempt, show } = useToast(), { user } = useSession();
  const state = useLoad(() => api.get(p.url + '/members'), [p.url]), away = useAway(p), today = new Date().toLocaleDateString('en-CA');
  const [adding, setAdding] = useState(null), [ask, setAsk] = useState(null), [days, setDays] = useState(null), names = useWeek();
  const plan = p.can('project.manage') && p.editable, works = m => ['manager', 'member'].includes(m.role);
  const manage = p.can('members.manage') && p.editable, appoint = p.can('managers.appoint'), invite = manage && p.can('members.invite'), may = state.data?.roles;
  const roles = ROLES.filter(r => r !== 'manager' || appoint);
  const run = async fn => { await attempt(fn); setAsk(null); await state.reload(); };
  const again = async m => { const r = await attempt(() => api.post(`${p.url}/members/${m.user_id}/invite`), null); if (r) show(r.link_error ? t('err_' + r.link_error) : t('iv_sent', { address: m.full_name }), !!r.link_error); };
  return (
    <>
      <div className="toolbar">{manage && <button className="btn primary" onClick={() => setAdding('find')}>{t('add_member')}</button>}{invite && <button className="btn" onClick={() => setAdding('invite')}>{t('iv_open')}</button>}
        {manage && !appoint && <span className="muted small">{t('managers_by_admin')}</span>}</div>
      <Loaded state={state}>{({ members, weekend }) => (members.length ? <><div className="table-wrap"><table>
        <thead><tr><th>{t('name')}</th><th>{t('username')}</th><th>{t('role')}</th>{(manage || plan) && <th>{t('actions')}</th>}</tr></thead>
        <tbody>{members.map(m => {
          const mine = manage && (m.role !== 'manager' || appoint) && m.user_id !== user.id;
          return (
            <tr key={m.user_id}><td>{m.full_name} {!m.is_active && <Tag>{t('disabled')}</Tag>}{m.waiting && m.is_active && <Tag kind="warn">{t('iv_waiting')}</Tag>}{works(m) && m.weekend && !sameWeek(m.weekend, weekend) && <span className="muted small block-line">{t('wd_person_off', { days: names(m.weekend) })}</span>}{away.of(m.user_id).slice(0, 1).map(a => <div key={a.first_day} className="small muted">{t(a.first_day <= today ? 'aw_member' : 'aw_soon', { from: day(a.first_day), to: day(a.last_day) })}</div>)}</td><td><bdi>{m.username}</bdi></td>
              <td>{mine ? <select aria-label={`${t('role')}: ${m.full_name}`} value={m.role} onChange={e => run(() => api.patch(`${p.url}/members/${m.user_id}`, { role: e.target.value }))}>{roles.map(r => <option key={r} value={r}>{t('role_' + r)}</option>)}</select> : t('role_' + m.role)}</td>
              {(manage || plan) && <td><span className="row">{plan && works(m) && <button className="btn small" aria-label={t('wd_edit_of', { name: m.full_name })} onClick={() => setDays(m)}>{t('wd_edit')}</button>}{mine && <>{invite && m.waiting && m.is_active && <button className="btn small" onClick={() => again(m)}>{t('iv_again')}</button>}<button className="btn small" onClick={() => setAsk(m)}>{t('remove')}</button></>}</span></td>}</tr>
          );
        })}</tbody>
      </table></div><p className="muted small wd-note">{t('wd_project', { days: names(weekend) })}</p></> : <p className="empty muted">{t('none')}</p>)}</Loaded>
      {adding === 'find' && <AddMember p={p} roles={roles} may={may} onInvite={invite ? () => setAdding('invite') : null} onClose={() => setAdding(null)} onAdded={() => { setAdding(null); state.reload(); }} />}
      {adding === 'invite' && <Invite p={p} roles={roles} can={may} onClose={() => setAdding(null)} onDone={() => { setAdding(null); state.reload(); }} />}
      {days && <AgreedDays p={p} member={days} week={state.data.weekend} onClose={() => setDays(null)} onSaved={() => { setDays(null); show(t('saved')); state.reload(); }} />}
      {ask && <Confirm title={t('remove_member_ask', { name: ask.full_name })} note={t('remove_member_note')} action={t('remove')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.del(`${p.url}/members/${ask.user_id}`))} />}
    </>
  );
}

function AddMember({ p, roles, may, onInvite, onClose, onAdded }) {
  const { t } = useI18n();
  const [q, setQ] = useState(''), [found, setFound] = useState(null), [who, setWho] = useState(null), [role, setRole] = useState('member');
  useEffect(() => {
    setFound(null);
    if (q.trim().length < 2) return;
    let live = true;
    const id = setTimeout(() => api.get(`${p.url}/members/candidates${qs({ q })}`).then(r => live && setFound(r.users), () => live && setFound([])), 250);
    return () => { live = false; clearTimeout(id); };
  }, [q, p.url]);
  return (
    <Dialog title={t('add_member')} onClose={onClose}>
      <Form submit={t('add')} onCancel={onClose} onSubmit={async () => {
        if (!who) throw { code: 'field_required', data: { field: 'user_id' } };
        await api.post(p.url + '/members', { user_id: who.id, role }); onAdded();
      }}>
        <Input label={t('find_user')} hint={t('find_by')} type="search" autoComplete="off" autoFocus value={q} onChange={v => { setQ(v); setWho(null); }} />
        {found && <div className="pick">{found.length ? found.map(u => <label key={u.id} className="check"><input type="radio" name="who" checked={who?.id === u.id} onChange={() => setWho(u)} /><span>{u.full_name} <bdi className="muted">{u.username}</bdi>{u.about && <span className="muted small"> · <bdi>{u.about}</bdi></span>}</span></label>) : onInvite ? <><span className="muted">{t('iv_none')}</span><span><button type="button" className="btn small" onClick={onInvite}>{t('iv_open')}</button></span></> : <span className="muted">{t('no_matches')}</span>}</div>}
        <Select label={t('role')} hint={t('role_hint_' + role)} value={role} onChange={setRole} options={roles.map(r => [r, t('role_' + r)])} />
        <RoleCan permissions={may?.[role]} />
      </Form>
    </Dialog>
  );
}
