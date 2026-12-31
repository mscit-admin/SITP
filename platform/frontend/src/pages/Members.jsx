import { useEffect, useState } from 'react';
import { Confirm, Dialog, Form, Input, Loaded, Select, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

const ROLES = ['manager', 'member', 'observer', 'client'];

export default function Members({ p }) {
  const { t } = useI18n(), { attempt } = useToast(), { user } = useSession();
  const state = useLoad(() => api.get(p.url + '/members'), [p.url]);
  const [adding, setAdding] = useState(false), [ask, setAsk] = useState(null);
  const manage = p.can('members.manage') && p.editable, appoint = p.can('managers.appoint');
  const roles = ROLES.filter(r => r !== 'manager' || appoint);
  const run = async fn => { await attempt(fn); setAsk(null); await state.reload(); };
  return (
    <>
      <div className="toolbar">{manage && <button className="btn primary" onClick={() => setAdding(true)}>{t('add_member')}</button>}
        {manage && !appoint && <span className="muted small">{t('managers_by_admin')}</span>}</div>
      <Loaded state={state}>{({ members }) => (members.length ? <div className="table-wrap"><table>
        <thead><tr><th>{t('name')}</th><th>{t('username')}</th><th>{t('role')}</th>{manage && <th>{t('actions')}</th>}</tr></thead>
        <tbody>{members.map(m => {
          const mine = manage && (m.role !== 'manager' || appoint) && m.user_id !== user.id;
          return (
            <tr key={m.user_id}><td>{m.full_name} {!m.is_active && <Tag>{t('disabled')}</Tag>}</td><td><bdi>{m.username}</bdi></td>
              <td>{mine ? <select aria-label={`${t('role')}: ${m.full_name}`} value={m.role} onChange={e => run(() => api.patch(`${p.url}/members/${m.user_id}`, { role: e.target.value }))}>{roles.map(r => <option key={r} value={r}>{t('role_' + r)}</option>)}</select> : t('role_' + m.role)}</td>
              {manage && <td>{mine && <button className="btn small" onClick={() => setAsk(m)}>{t('remove')}</button>}</td>}</tr>
          );
        })}</tbody>
      </table></div> : <p className="empty muted">{t('none')}</p>)}</Loaded>
      {adding && <AddMember p={p} roles={roles} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); state.reload(); }} />}
      {ask && <Confirm title={t('remove_member_ask', { name: ask.full_name })} note={t('remove_member_note')} action={t('remove')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.del(`${p.url}/members/${ask.user_id}`))} />}
    </>
  );
}

function AddMember({ p, roles, onClose, onAdded }) {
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
        {found && <div className="pick">{found.length ? found.map(u => <label key={u.id} className="check"><input type="radio" name="who" checked={who?.id === u.id} onChange={() => setWho(u)} /><span>{u.full_name} <bdi className="muted">{u.username}</bdi>{u.about && <span className="muted small"> · <bdi>{u.about}</bdi></span>}</span></label>) : <span className="muted">{t('no_matches')}</span>}</div>}
        <Select label={t('role')} hint={t('role_hint_' + role)} value={role} onChange={setRole} options={roles.map(r => [r, t('role_' + r)])} />
      </Form>
    </Dialog>
  );
}
