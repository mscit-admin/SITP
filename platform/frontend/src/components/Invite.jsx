import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import { Check, Dialog, Form, Input, Select, useLoad, useToast } from './ui.jsx';
import '../styles/invite.css';

const ROLES = ['manager', 'member', 'observer', 'client'];

// What a role may do now. permissions: its list from the server.
export function RoleCan({ permissions }) {
  const { t } = useI18n(), { user } = useSession();
  return permissions ? <details className="iv-can"><summary>{t('iv_can')}</summary><ul>{permissions.map(x => <li key={x}>{t('perm_' + x)}</li>)}</ul>{user.is_system_admin && <p className="muted small">{t('iv_can_change')}</p>}</details> : null;
}

// To one project (p and the roles this person may give), or from the administration to the platform and any projects.
export default function Invite({ p, roles = ROLES, can, onClose, onDone }) {
  const { t, nm, lang } = useI18n(), { show } = useToast(), { user } = useSession();
  const mail = useLoad(() => api.get('/me/email'), []), projects = useLoad(() => (p ? null : api.get('/projects').then(r => r.projects.filter(x => x.status !== 'archived'))), []);
  const table = useLoad(() => (p ? null : api.get('/permissions').then(r => Object.fromEntries(r.roles.map(x => [x, r.permissions.filter(y => y.cells[x].value).map(y => y.key)])))), []), may = can ?? table.data;
  const [f, set] = useState({ full_name: '', email: '', language: lang, is_system_admin: false }), [role, setRole] = useState('member'), [places, setPlaces] = useState([{ project_id: '', role: 'member' }]);
  const on = k => v => set({ ...f, [k]: v }), place = (i, x) => setPlaces(places.map((y, j) => (j === i ? { ...y, ...x } : y)));
  const list = projects.data ?? [], free = i => list.filter(x => x.id === Number(places[i].project_id) || !places.some(y => Number(y.project_id) === x.id));
  const send = async () => {
    const { is_system_admin: admin, ...who } = f;
    const r = p ? await api.post(p.url + '/members/invite', { ...who, role })
      : await api.post('/users/invite', { ...who, ...(admin ? { is_system_admin: true } : {}), projects: places.filter(x => x.project_id).map(x => ({ project_id: Number(x.project_id), role: x.role })) });
    if (r.added) show(t('iv_added', { name: r.user.full_name })); else if (r.link_error) show(t('iv_failed', { reason: t('err_' + r.link_error) }), true); else show(t('iv_sent', { address: f.email.trim() }));
    onDone();
  };
  const choices = roles.map(r => [r, t('role_' + r)]);
  return (
    <Dialog title={p ? t('iv_to_project', { project: nm(p.project) }) : t('iv_title')} onClose={onClose}>
      {mail.data && !mail.data.enabled ? <><p className="notice">{t('iv_email_off')} {user.is_system_admin ? <Link to="/admin/email">{t('iv_email_link')}</Link> : t('iv_email_ask')}</p><div className="dialog-actions"><button className="btn" onClick={onClose}>{t('close')}</button></div></> : (
        <Form submit={t('iv_send')} onCancel={onClose} onSubmit={send}>
          <Input label={t('full_name')} required autoFocus maxLength={150} value={f.full_name} onChange={on('full_name')} />
          <Input label={t('email')} hint={t('iv_new_d')} type="email" dir="ltr" required value={f.email} onChange={on('email')} />
          <Select label={t('language')} value={f.language} onChange={on('language')} options={[['ar', 'العربية'], ['en', 'English']]} />
          {p ? <><Select label={t('role')} value={role} onChange={setRole} options={choices} /><RoleCan permissions={may?.[role]} /></> : <>
            <fieldset className="plain"><legend>{t('iv_projects')}</legend>
              {places.map((x, i) => <div key={i} className="iv-place">
                <div className="row"><select aria-label={t('project')} value={x.project_id} onChange={e => place(i, { project_id: e.target.value })}><option value="">{t('choose_project')}</option>{free(i).map(y => <option key={y.id} value={y.id}>{nm(y)} ({y.code})</option>)}</select>
                  <select aria-label={t('role')} value={x.role} onChange={e => place(i, { role: e.target.value })}>{choices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  {places.length > 1 && <button type="button" className="btn small" aria-label={t('iv_remove_project')} title={t('iv_remove_project')} onClick={() => setPlaces(places.filter((_, j) => j !== i))}>×</button>}</div>
                {x.project_id && <RoleCan permissions={may?.[x.role]} />}</div>)}
              {places.every(x => x.project_id) && places.length < Math.min(20, list.length) ? <button type="button" className="btn small" onClick={() => setPlaces([...places, { project_id: '', role: 'member' }])}>{t('iv_add_project')}</button>
                : !places.some(x => x.project_id) && <p className="muted small">{t('iv_projects_d')}</p>}</fieldset>
            <Check label={t('system_admin')} value={f.is_system_admin} onChange={on('is_system_admin')} />{f.is_system_admin && <p className="notice">{t('iv_admin_d')}</p>}</>}
        </Form>)}
    </Dialog>
  );
}
