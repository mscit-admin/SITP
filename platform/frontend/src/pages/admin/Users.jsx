import { useState } from 'react';
import { Check, Confirm, Copyable, Dialog, Form, Input, Loaded, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { useSession } from '../../lib/session.jsx';

export default function Users() {
  const { t, time } = useI18n(), { attempt } = useToast(), me = useSession().user;
  const state = useLoad(() => api.get('/users'), []);
  const [form, setForm] = useState(null), [ask, setAsk] = useState(null), [password, setPassword] = useState(null);
  const reset = async () => {
    const r = await attempt(() => api.post(`/users/${ask.user.id}/${ask.kind === 'password' ? 'reset-password' : 'reset-2fa'}`));
    if (r?.temporary_password) setPassword({ name: ask.user.full_name, value: r.temporary_password });
    setAsk(null); state.reload();
  };
  return (
    <>
      <div className="head"><h1>{t('users')}</h1><button className="btn primary" onClick={() => setForm({})}>{t('new_user')}</button></div>
      <Loaded state={state}>{({ users }) => <div className="table-wrap"><table>
        <thead><tr><th>{t('full_name')}</th><th>{t('username')}</th><th>{t('projects')}</th><th>{t('two_factor')}</th><th>{t('last_login')}</th><th>{t('actions')}</th></tr></thead>
        <tbody>{users.map(u => (
          <tr key={u.id} className={u.is_active ? '' : 'dim'}>
            <td><strong>{u.full_name}</strong> {u.is_system_admin && <Tag kind="info">{t('system_admin')}</Tag>} {!u.is_active && <Tag>{t('disabled')}</Tag>} {u.paused && <Tag kind="bad">{t('paused')}</Tag>}{u.email && <div className="muted small"><bdi>{u.email}</bdi></div>}</td>
            <td><bdi>{u.username}</bdi></td><td className="num">{u.projects}</td><td>{t(u.totp_enabled ? 'on' : 'off')}</td><td>{u.last_login_at ? time(u.last_login_at) : t('never')}</td>
            <td><span className="row"><button className="btn small" onClick={() => setForm(u)}>{t('edit')}</button>
              {u.id !== me.id && <><button className="btn small" onClick={() => setAsk({ user: u, kind: 'password' })}>{t('reset_password')}</button>
                {u.totp_enabled && <button className="btn small" onClick={() => setAsk({ user: u, kind: '2fa' })}>{t('reset_2fa')}</button>}</>}</span></td>
          </tr>
        ))}</tbody>
      </table></div>}</Loaded>
      {form && <UserForm user={form} onClose={() => setForm(null)} onSaved={r => { setForm(null); state.reload(); if (r.temporary_password) setPassword({ name: r.user.full_name, value: r.temporary_password }); }} />}
      {ask && <Confirm title={t(ask.kind === 'password' ? 'reset_password' : 'reset_2fa')} note={t(ask.kind === 'password' ? 'reset_password_ask' : 'reset_2fa_ask', { name: ask.user.full_name })} action={t('confirm')} onClose={() => setAsk(null)} onConfirm={reset} />}
      {password && <Dialog title={t('temp_password')} onClose={() => setPassword(null)}><p>{t('temp_password_text', { name: password.name })}</p><Copyable text={password.value} />
        <div className="dialog-actions"><button className="btn primary" onClick={() => setPassword(null)}>{t('close')}</button></div></Dialog>}
    </>
  );
}

function UserForm({ user, onClose, onSaved }) {
  const { t } = useI18n();
  const [f, set] = useState({ full_name: user.full_name ?? '', email: user.email ?? '', is_system_admin: !!user.is_system_admin, ...(user.id ? { is_active: user.is_active } : { username: '' }) });
  const on = k => v => set({ ...f, [k]: v });
  return (
    <Dialog title={user.id ? `${t('edit')}: ${user.full_name}` : t('new_user')} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => onSaved(user.id ? await api.patch(`/users/${user.id}`, f) : await api.post('/users', f))}>
        <Input label={t('full_name')} required value={f.full_name} onChange={on('full_name')} />
        {!user.id && <Input label={t('username')} dir="ltr" autoCapitalize="none" required value={f.username} onChange={on('username')} />}
        <Input label={`${t('email')} (${t('optional')})`} type="email" dir="ltr" value={f.email} onChange={on('email')} />
        <Check label={t('system_admin')} value={f.is_system_admin} onChange={on('is_system_admin')} />
        {user.id && <Check label={t('active')} value={f.is_active} onChange={on('is_active')} />}
      </Form>
    </Dialog>
  );
}
