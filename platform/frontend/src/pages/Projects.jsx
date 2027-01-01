import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CopyProject } from '../components/CopyProject.jsx';
import { Bar, Dialog, Form, Input, Loaded, Pct, ProjectStatus, Tag, useLoad } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

export default function Projects() {
  const { t, nm, day } = useI18n();
  const { user, refresh } = useSession();
  const [adding, setAdding] = useState(false), [copying, setCopying] = useState(false), navigate = useNavigate();
  const list = useLoad(() => api.get('/projects'), []);
  return (
    <>
      <div className="head"><h1>{t('projects')}</h1>{user.is_system_admin && <>{list.data?.projects.length > 0 && <button className="btn" onClick={() => setCopying(true)}>{t('cpp_open')}</button>}<button className="btn primary" onClick={() => setAdding(true)}>{t('new_project')}</button></>}</div>
      <Loaded state={list}>{({ projects }) => (projects.length ? (
        <ul className="projects">{projects.map(p => (
          <li key={p.id}><Link to={`/projects/${p.id}`} className={'card project' + (p.status === 'archived' ? ' dim' : '')}>
            <span className="row between"><bdi className="code">{p.code}</bdi><ProjectStatus status={p.status} /></span>
            <strong>{nm(p)}</strong>
            <span className="row between"><span className="muted">{p.tasks === undefined ? t('progress') : t('done_of', { done: p.done, total: p.tasks })}</span><Pct value={p.pct} /></span>
            <Bar value={p.pct} label={t('progress')} />
            {p.overdue > 0 && <span><Tag kind="bad">{t('overdue_n', { n: p.overdue })}</Tag></span>}
            <span className="muted small">{t('role_' + p.role)}{p.due_date && <> · {t('due_date')}: {day(p.due_date)}</>}</span>
          </Link></li>
        ))}</ul>
      ) : <div className="empty"><h2>{t('no_projects')}</h2><p className="muted">{t(user.is_system_admin ? 'no_projects_admin' : 'no_projects_user')}</p></div>)}</Loaded>
      {adding && <Dialog title={t('new_project')} onClose={() => setAdding(false)}><NewProject onCancel={() => setAdding(false)} onDone={p => { if (!user.dashboard) refresh(); navigate(`/projects/${p.id}`); }} /></Dialog>}
      {copying && <CopyProject projects={list.data.projects} onClose={() => setCopying(false)} onLate={list.reload} />}
    </>
  );
}

function NewProject({ onDone, onCancel }) {
  const { t } = useI18n();
  const [f, set] = useState({ code: '', name_ar: '', name_en: '', start_date: '', due_date: '' });
  const [managers, setManagers] = useState([]);
  const users = useLoad(() => api.get('/users'), []);
  const on = k => v => set({ ...f, [k]: v });
  return (
    <Form onCancel={onCancel} onSubmit={async () => onDone(await api.post('/projects', { ...f, manager_ids: managers }))}>
      <Input label={t('name_ar')} dir="rtl" required value={f.name_ar} onChange={on('name_ar')} />
      <Input label={t('name_en')} dir="ltr" required value={f.name_en} onChange={on('name_en')} />
      <Input label={t('project_code')} hint={t('code_hint')} dir="ltr" required maxLength={20} value={f.code} onChange={on('code')} />
      <div className="two-col tight">
        <Input label={t('start_date')} type="date" value={f.start_date} onChange={on('start_date')} />
        <Input label={t('due_date')} type="date" value={f.due_date} onChange={on('due_date')} />
      </div>
      <fieldset><legend>{t('managers')} <span className="muted">({t('optional')})</span></legend>
        <Loaded state={users}>{d => <div className="pick">{d.users.filter(u => u.is_active).map(u => (
          <label key={u.id} className="check"><input type="checkbox" checked={managers.includes(u.id)}
            onChange={e => setManagers(e.target.checked ? [...managers, u.id] : managers.filter(x => x !== u.id))} />{u.full_name} <bdi className="muted">{u.username}</bdi></label>
        ))}</div>}</Loaded>
      </fieldset>
    </Form>
  );
}
