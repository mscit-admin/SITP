import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import '../styles/copy.css';
import { Check, Dialog, Form, Input, Select } from './ui.jsx';

// A new project from one of these. The new one opens with a summary (CopiedNotice), or onLate() is called when the dialog was
// closed before the answer: the project is there, but the person is doing something else.
export function CopyProject({ projects, onClose, onLate }) {
  const { t, nm, day } = useI18n(), navigate = useNavigate();
  const [from, setFrom] = useState(''), [f, set] = useState({ code: '', name_ar: '', name_en: '', start_date: '' }), [busy, setBusy] = useState(false);
  const [take, setTake] = useState({ dates: true, milestones: true, labels: true, columns: true, checklists: true, members: false, assignees: false });
  const source = projects.find(p => p.id === Number(from)), on = k => v => set({ ...f, [k]: v }), choose = k => v => setTake({ ...take, [k]: v });
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const dated = take.dates && !!f.start_date, sub = 'cpp-sub';
  const save = async () => {
    setBusy(true);
    try {
      const { project, copied } = await api.post(`/projects/${source.id}/copy`, { ...f, ...take, milestones: take.milestones && take.dates, assignees: take.assignees && take.members });
      if (open.current) navigate(`/projects/${project.id}`, { state: { copied, from: source.code } });
      else onLate();
    } finally { setBusy(false); }
  };
  return (
    <Dialog title={t('cpp_open')} onClose={onClose}>
      <Form onSubmit={save} onCancel={onClose} submit={t(busy ? 'cpp_busy' : 'cpp_do')}>
        <Select label={t('cpp_from')} required value={from} onChange={setFrom} options={[['', t('cpp_choose')], ...projects.map(p => [p.id, `${nm(p)} (\u2068${p.code}\u2069)${p.status === 'archived' ? ` · ${t('status_archived')}` : ''}`])]} />
        <Input label={t('name_ar')} dir="rtl" required maxLength={200} value={f.name_ar} onChange={on('name_ar')} />
        <Input label={t('name_en')} dir="ltr" required maxLength={200} value={f.name_en} onChange={on('name_en')} />
        <div className="two-col tight">
          <Input label={t('project_code')} hint={t('code_hint')} dir="ltr" required maxLength={20} value={f.code} onChange={on('code')} />
          <Input label={t('start_date')} hint={source?.start_date ? t('cpp_old_start', { day: day(source.start_date) }) : undefined} type="date" value={f.start_date} onChange={on('start_date')} />
        </div>
        <fieldset className="cpp"><legend>{t('cpp_take')}</legend>
          <p className="muted small">{t('cpp_always')}</p>
          <Check label={t('cpp_dates')} value={take.dates} onChange={choose('dates')} />
          <p className={'small ' + sub + (take.dates && !dated ? '' : ' muted')}>{t(take.dates && !dated ? 'cpp_dates_need' : 'cpp_dates_hint')}</p>
          <Check label={t('milestones')} disabled={!take.dates} value={take.milestones && take.dates} onChange={choose('milestones')} />
          <Check label={t('labels')} value={take.labels} onChange={choose('labels')} />
          <Check label={t('cpp_columns')} value={take.columns} onChange={choose('columns')} />
          <Check label={t('cpp_checklists')} value={take.checklists} onChange={choose('checklists')} />
          <Check label={t('cpp_members')} value={take.members} onChange={choose('members')} />
          <span className={sub}><Check label={t('cpp_assignees')} disabled={!take.members} value={take.assignees && take.members} onChange={choose('assignees')} /></span>
        </fieldset>
        <p className="muted small">{t('cpp_never')}</p>
        <p className="muted small" role="status">{busy && t('cpp_wait')}</p>
      </Form>
    </Dialog>
  );
}

const LEVELS = [['groups', 'group'], ['components', 'component'], ['tasks', 'task']], COUNTS = [['dependencies', 'cpp_n_dependencies'], ['milestones', 'milestones'], ['copied_labels', 'labels'], ['board_columns', 'cpp_columns'],
  ['checklist_items', 'cpp_n_items'], ['members', 'members'], ['assigned', 'cpp_n_assigned']];
// What was copied, on the page of the new project, until it is closed or another page is opened.
export function CopiedNotice({ p }) {
  const { t } = useI18n(), { state, pathname } = useLocation(), navigate = useNavigate();
  if (!state?.copied) return null;
  const { copied, from } = state, counts = [...LEVELS.map(([k, l]) => [k, p.level(l)]), ...COUNTS.map(([k, l]) => [k, t(l)])];
  return (
    <section className="card cpp-done" role="status" aria-label={t('cpp_done', { code: from })}>
      <div className="row between"><strong>{t('cpp_done', { code: from })}</strong><button className="btn small" onClick={() => navigate(pathname, { replace: true })}>{t('close')}</button></div>
      <ul>{counts.filter(([k]) => copied[k] > 0).map(([k, l]) => <li key={k}>{l}: <bdi className="num">{copied[k]}</bdi></li>)}</ul>
      {!copied.members && <p className="muted small">{t('cpp_no_members')} <Link to={`/projects/${p.id}/members`}>{t('members')}</Link></p>}
    </section>
  );
}
