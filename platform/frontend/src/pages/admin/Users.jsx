import { useState } from 'react';
import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { Check, Confirm, Copyable, Dialog, Field, Filter, Form, Input, Loaded, ProjectStatus, Select, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import Invite from '../../components/Invite.jsx';
import { personFinder } from '../../lib/people.js';
import { useSession } from '../../lib/session.jsx';
import ImportUsers from './ImportUsers.jsx';
import '../../styles/admin-users.css';

const ROLES = ['manager', 'member', 'observer', 'client'];

export default function Users() {
  return <Routes><Route index element={<List />} /><Route path="import" element={<ImportUsers />} /><Route path=":id" element={<User />} /><Route path="*" element={<Navigate to="/admin/users" replace />} /></Routes>;
}

// Editing and resetting an account, for the list and for the user's own page. → { open, buttons(user), dialogs }
function useAccount(reload) {
  const { t } = useI18n(), { attempt, show } = useToast(), me = useSession().user;
  const [form, setForm] = useState(null), [ask, setAsk] = useState(null), [password, setPassword] = useState(null);
  const mail = useLoad(() => api.get('/me/email'), []).data?.enabled;
  const reset = async () => {
    if (ask.kind === 'link') { await attempt(() => api.post(`/users/${ask.user.id}/send-link`), t('em_link_sent', { address: ask.user.email })); setAsk(null); return; }
    const r = await attempt(() => api.post(`/users/${ask.user.id}/${ask.kind === 'password' ? 'reset-password' : 'reset-2fa'}`));
    if (r?.temporary_password) setPassword({ name: ask.user.full_name, value: r.temporary_password });
    setAsk(null); reload();
  };
  return {
    open: setForm,
    buttons: u => <span className="row"><button className="btn small" onClick={() => setForm(u)}>{t('edit')}</button>
      {u.id !== me.id && <><button className="btn small" onClick={() => setAsk({ user: u, kind: 'password' })}>{t('reset_password')}</button>
        {mail && u.email && u.is_active && <button className="btn small" onClick={() => setAsk({ user: u, kind: 'link' })}>{t(u.last_login_at ? 'em_send_link' : 'em_send_invite')}</button>}
        {u.totp_enabled && <button className="btn small" onClick={() => setAsk({ user: u, kind: '2fa' })}>{t('reset_2fa')}</button>}</>}</span>,
    dialogs: <>
      {form && <UserForm user={form} mail={mail} onClose={() => setForm(null)} onSaved={r => { setForm(null); reload(); if (r.temporary_password) setPassword({ name: r.user.full_name, value: r.temporary_password }); else if (r.link_sent) show(t('em_link_sent', { address: r.user.email })); else if (r.link_error) show(t('em_link_failed', { reason: t('err_' + r.link_error) }), true); }} />}
      {ask && <Confirm title={t({ password: 'reset_password', '2fa': 'reset_2fa', link: ask.user.last_login_at ? 'em_send_link' : 'em_send_invite' }[ask.kind])} note={t({ password: 'reset_password_ask', '2fa': 'reset_2fa_ask', link: 'em_link_ask' }[ask.kind], { name: ask.user.full_name, address: ask.user.email })} action={t('confirm')} onClose={() => setAsk(null)} onConfirm={reset} />}
      {password && <Dialog title={t('temp_password')} onClose={() => setPassword(null)}><p>{t('temp_password_text', { name: password.name })}</p><Copyable text={password.value} />
        <div className="dialog-actions"><button className="btn primary" onClick={() => setPassword(null)}>{t('close')}</button></div></Dialog>}
    </>,
  };
}
function Marks({ u }) {
  const { t } = useI18n();
  return <>{u.is_system_admin && <Tag kind="info">{t('system_admin')}</Tag>} {!u.is_active && <Tag>{t('disabled')}</Tag>} {u.paused && <Tag kind="bad">{t('paused')}</Tag>}</>;
}

function List() {
  const { t, time } = useI18n();
  const state = useLoad(() => api.get('/users'), []), account = useAccount(state.reload);
  const [q, setQ] = useState(''), [active, setActive] = useState(''), [admins, setAdmins] = useState(false), [no2fa, setNo2fa] = useState(false), [inviting, setInviting] = useState(false);
  const found = personFinder(q);
  const match = u => found(u) && (!active || u.is_active === (active === 'active'))
    && (!admins || u.is_system_admin) && (!no2fa || !u.totp_enabled);
  return (
    <>
      <div className="head"><h1>{t('users')}</h1><Link className="btn" to="/admin/users/import">{t('im_open')}</Link><button className="btn" onClick={() => setInviting(true)}>{t('iv_open')}</button><button className="btn primary" onClick={() => account.open({})}>{t('new_user')}</button></div>
      <div className="toolbar">
        <input type="search" className="user-search" aria-label={t('search_users')} placeholder={t('search_users')} value={q} onChange={e => setQ(e.target.value)} />
        <Filter label={t('account_state')} value={active} onChange={setActive} options={[['active', t('active')], ['disabled', t('disabled')]]} />
        <Check label={t('only_admins')} value={admins} onChange={setAdmins} /><Check label={t('only_no_2fa')} value={no2fa} onChange={setNo2fa} />
      </div>
      <Loaded state={state}>{({ users }) => {
        const list = users.filter(match);
        if (!list.length) return <p className="empty muted">{t('no_users_found')}</p>;
        return <><div className="table-wrap"><table className="users">
          <thead><tr><th>{t('full_name')}</th><th>{t('username')}</th><th>{t('projects')}</th><th>{t('two_factor')}</th><th>{t('last_login')}</th><th>{t('actions')}</th></tr></thead>
          <tbody>{list.map(u => (
            <tr key={u.id} className={u.is_active ? '' : 'dim'}>
              <td><Link to={`/admin/users/${u.id}`}><strong>{u.full_name}</strong></Link> <Marks u={u} />{(u.job_title || u.department) && <div className="muted small"><bdi>{[u.job_title, u.department].filter(Boolean).join(' · ')}</bdi></div>}{u.email && <div className="muted small"><bdi>{u.email}</bdi></div>}</td>
              <td><bdi>{u.username}</bdi></td><td className="num">{u.projects}</td><td>{t(u.totp_enabled ? 'on' : 'off')}</td><td>{u.last_login_at ? time(u.last_login_at) : t('never')}</td>
              <td>{account.buttons(u)}</td>
            </tr>
          ))}</tbody>
        </table></div><p className="muted small perm-note" role="status">{t('users_n', { n: list.length })}</p></>;
      }}</Loaded>
      {account.dialogs}
      {inviting && <Invite onClose={() => setInviting(false)} onDone={() => { setInviting(false); state.reload(); }} />}
    </>
  );
}

function User() {
  const { id } = useParams(), { t, time, day, nm } = useI18n(), { attempt } = useToast();
  const state = useLoad(() => api.get(`/users/${encodeURIComponent(id)}`), [id]), account = useAccount(state.reload);
  const [ask, setAsk] = useState(null);         // { m, role }: another role; { m }: removal
  const run = async fn => { await attempt(fn); setAsk(null); await state.reload(); };
  const url = m => `/users/${id}/projects/${m.id}`, change = (m, role) => run(() => api.patch(url(m), { role }));
  return (
    <>
      <p><Link to="/admin/users">{t('users')}</Link></p>
      <Loaded state={state}>{({ user: u, memberships, available }) => (
        <>
          <div className="head"><h1>{u.full_name}</h1><Marks u={u} /></div>
          <section className="card block"><h2>{t('user_account')}</h2>
            <dl className="user-data"><dt>{t('username')}</dt><dd><bdi>{u.username}</bdi></dd><dt>{t('email')}</dt><dd><bdi>{u.email ?? '—'}</bdi></dd>
              <dt>{t('employee_no')}</dt><dd><bdi>{u.employee_no ?? '—'}</bdi></dd><dt>{t('phone')}</dt><dd><bdi dir="ltr">{u.phone ?? '—'}</bdi></dd><dt>{t('job_title')}</dt><dd>{u.job_title || '—'}</dd><dt>{t('department')}</dt><dd>{u.department || '—'}</dd>
              <dt>{t('manager_id')}</dt><dd>{u.manager ?? '—'}</dd>{u.annual_leave_days !== null && <><dt>{t('annual_leave_days')}</dt><dd>{u.annual_leave_days}</dd></>}
              <dt>{t('last_login')}</dt><dd>{u.last_login_at ? time(u.last_login_at) : t('never')}</dd><dt>{t('two_factor')}</dt><dd>{t(u.totp_enabled ? 'on' : 'off')}</dd>
              <dt>{t('language')}</dt><dd>{u.language === 'ar' ? 'العربية' : 'English'}</dd><dt>{t('created_on')}</dt><dd>{day(u.created_at)}</dd></dl>
            {account.buttons(u)}</section>
          <section className="block"><h2>{t('in_projects')}</h2>
            {u.is_system_admin && <p className="muted small">{t('admin_sees_all')}</p>}
            {memberships.length ? <div className="table-wrap"><table className="memberships">
              <thead><tr><th>{t('project')}</th><th>{t('role')}</th><th>{t('assigned_n')}</th><th>{t('actions')}</th></tr></thead>
              <tbody>{memberships.map(m => {
                const open = m.status !== 'archived';
                return (
                  <tr key={m.id}><td><Link to={`/projects/${m.id}`}>{nm(m)}</Link> <ProjectStatus status={m.status} /><div className="code"><bdi>{m.code}</bdi></div></td>
                    <td>{open ? <select aria-label={`${t('role')}: ${nm(m)}`} value={m.role} onChange={e => (m.assigned && ['observer', 'client'].includes(e.target.value) ? setAsk({ m, role: e.target.value }) : change(m, e.target.value))}>
                      {ROLES.map(r => <option key={r} value={r}>{t('role_' + r)}</option>)}</select> : t('role_' + m.role)}</td>
                    <td className="num">{m.assigned}</td><td>{open && <button className="btn small" onClick={() => setAsk({ m })}>{t('remove')}</button>}</td></tr>
                );
              })}</tbody>
            </table></div> : <p className="muted">{t('no_memberships')}</p>}</section>
          {!u.is_active ? <p className="muted">{t('disabled_no_add')}</p> : available.length ? <AddProject key={memberships.length} user={u} projects={available} onAdded={state.reload} /> : <p className="muted">{t('no_more_projects')}</p>}
          {ask && (ask.role
            ? <Confirm title={t('role_change_ask', { name: u.full_name, role: t('role_' + ask.role) })} note={t('role_change_note', { n: ask.m.assigned })} action={t('change_role')} onClose={() => setAsk(null)} onConfirm={() => change(ask.m, ask.role)} />
            : <Confirm title={t('remove_from_ask', { name: u.full_name, project: nm(ask.m) })} note={t('remove_member_note')} action={t('remove')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.del(url(ask.m)))} />)}
        </>
      )}</Loaded>
      {account.dialogs}
    </>
  );
}

function AddProject({ user, projects, onAdded }) {
  const { t, nm } = useI18n(), { show } = useToast();
  const [project, setProject] = useState(''), [role, setRole] = useState('member');
  return (
    <section className="card narrow"><h2>{t('add_to_project')}</h2>
      <Form submit={t('add')} onSubmit={async () => { await api.post(`/users/${user.id}/projects/${project}`, { role }); show(t('saved')); await onAdded(); }}>
        <div className="two-col tight">
          <Select label={t('project')} required value={project} onChange={setProject} options={[['', t('choose_project')], ...projects.map(p => [p.id, `${nm(p)} (${p.code})`])]} />
          <Select label={t('role')} value={role} onChange={setRole} options={ROLES.map(r => [r, t('role_' + r)])} />
        </div>
      </Form>
    </section>
  );
}

function UserForm({ user, mail, onClose, onSaved }) {
  const { t } = useI18n(), [invite, setInvite] = useState(true), canInvite = !user.id && mail;
  const [f, set] = useState({ full_name: user.full_name ?? '', email: user.email ?? '', employee_no: user.employee_no ?? '', phone: user.phone ?? '', job_title: user.job_title ?? '', department: user.department ?? '', is_system_admin: !!user.is_system_admin, manager_id: user.manager_id ?? null, annual_leave_days: user.annual_leave_days ?? '', ...(user.id ? { is_active: user.is_active } : { username: '' }) });
  const on = k => v => set({ ...f, [k]: v }), body = () => ({ ...f, annual_leave_days: f.annual_leave_days === '' ? null : Number(f.annual_leave_days) });
  return (
    <Dialog title={user.id ? `${t('edit')}: ${user.full_name}` : t('new_user')} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => onSaved(user.id ? await api.patch(`/users/${user.id}`, body()) : await api.post('/users', { ...body(), ...(canInvite && invite && f.email.trim() ? { send_link: true } : {}) }))}>
        <Input label={t('full_name')} required value={f.full_name} onChange={on('full_name')} />
        {!user.id && <Input label={t('username')} dir="ltr" autoCapitalize="none" required value={f.username} onChange={on('username')} />}
        <Input label={`${t('email')} (${t('optional')})`} type="email" dir="ltr" value={f.email} onChange={on('email')} />
        <div className="two-col tight">
          <Input label={`${t('employee_no')} (${t('optional')})`} dir="ltr" maxLength={40} value={f.employee_no} onChange={on('employee_no')} />
          <Input label={`${t('phone')} (${t('optional')})`} type="tel" dir="ltr" maxLength={40} value={f.phone} onChange={on('phone')} />
          <Input label={`${t('job_title')} (${t('optional')})`} maxLength={100} value={f.job_title} onChange={on('job_title')} />
          <Input label={`${t('department')} (${t('optional')})`} maxLength={100} value={f.department} onChange={on('department')} />
        </div>
        <ManagerPick self={user.id} value={f.manager_id} onChange={on('manager_id')} />
        <Input label={`${t('annual_leave_days')} (${t('optional')})`} hint={t('at_own_days_d')} type="number" min={0} max={366} step={1} value={f.annual_leave_days} onChange={on('annual_leave_days')} />
        <Check label={t('system_admin')} value={f.is_system_admin} onChange={on('is_system_admin')} />
        {canInvite && <div><Check label={t('em_invite')} value={invite && !!f.email.trim()} disabled={!f.email.trim()} onChange={setInvite} /><p className="muted small">{t(f.email.trim() ? 'em_invite_d' : 'em_invite_needs')}</p></div>}
        {user.id && <Check label={t('active')} value={f.is_active} onChange={on('is_active')} />}
      </Form>
    </Dialog>
  );
}

// One person, found by name as in the list of users (lib/people.js)
function ManagerPick({ self, value, onChange }) {
  const { t } = useI18n(), users = useLoad(() => api.get('/users').then(r => r.users), []).data ?? [], [q, setQ] = useState('');
  const chosen = users.find(u => u.id === value), found = q.trim().length < 2 ? null : users.filter(u => u.is_active && u.id !== self && personFinder(q)(u)).slice(0, 8);
  const label = `${t('manager_id')} (${t('optional')})`, about = u => [u.job_title, u.department].filter(Boolean).join(' · ');
  if (value) return <div className="field"><span className="muted">{label}</span><div className="at-pick"><span>{chosen?.full_name ?? '…'} {chosen && !chosen.is_active && <Tag>{t('disabled')}</Tag>}</span><button type="button" className="link" aria-label={t('at_manager_remove')} onClick={() => onChange(null)}>{t('remove')}</button></div><small className="muted">{t('at_manager_d')}</small></div>;
  return <>
    <Field label={label} hint={t('at_manager_d')}>{id => <input id={id} type="search" autoComplete="off" placeholder={t('at_manager_find')} value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />}</Field>
    {found && <div className="pick found">{found.length ? found.map(u => <button key={u.id} type="button" className="link" onClick={() => { onChange(u.id); setQ(''); }}>+ {u.full_name} <span className="muted small"><bdi>{about(u) || u.username}</bdi></span></button>) : <span className="muted">{t('no_matches')}</span>}</div>}
  </>;
}
