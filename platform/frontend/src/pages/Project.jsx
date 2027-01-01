import { useState } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { CopiedNotice } from '../components/CopyProject.jsx';
import { useOpenRequests } from '../components/Requests.jsx';
import { Area, Bar, Check, Form, Input, Loaded, Pct, ProjectStatus, Select, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import WorkingDays from '../components/WorkingDays.jsx';
import { usePlace } from '../components/Shell.jsx';
import { AuditList } from './admin/Audit.jsx';
import Approvals from './Approvals.jsx';
import Board from './Board.jsx';
import Chat from './Chat.jsx';
import Gantt from './Gantt.jsx';
import Members from './Members.jsx';
import Report from './Report.jsx';
import Schedule from './Schedule.jsx';
import Structure from './Structure.jsx';
import Task from './Task.jsx';
import Tasks from './Tasks.jsx';

const STATUSES = ['planning', 'active', 'on_hold', 'done', 'archived'];
const LEVELS = ['group', 'component', 'task'];

export default function Project() {
  const { id } = useParams();
  const state = useLoad(() => api.get(`/projects/${encodeURIComponent(id)}`), [id]);
  return <Loaded state={state}>{d => <Open id={id} d={d} reload={state.reload} />}</Loaded>;
}

const ICONS = { overview: 'overview', structure: 'structure', task: 'tasks', board: 'board', gantt: 'gantt', schedule: 'schedule', report: 'report', approvals: 'approvals', members: 'members', chat: 'chat', audit: 'audit', settings: 'settings' };
function Open({ id, d, reload }) {
  const { t, nm, lang } = useI18n();
  const p = d.project, can = x => d.permissions.includes(x);
  const ctx = { ...d, id, url: `/projects/${p.id}`, reload, can, editable: p.status !== 'archived',
    level: l => p.labels?.[`${l}_${lang}`] || p.labels?.[`${l}_ar`] || t(l) };
  const asked = useOpenRequests(ctx.url, can('task.view'), d), approvals = asked > 0 || (p.approval_required && can('task.progress'));
  const tabs = [['', 'overview'], ...(can('task.view') ? [['structure', 'structure'], ['tasks', 'task'], ['board', 'board'], ['gantt', 'gantt'], ['schedule', 'schedule'], ...(approvals ? [['approvals', 'approvals']] : []), ...(can('report.export') ? [['report', 'report']] : []), ['members', 'members']] : []),
    ...(can('chat.use') ? [['chat', 'chat']] : []), ...(can('audit.view') ? [['audit', 'audit']] : []), ...(can('project.manage') ? [['settings', 'settings']] : [])];
  const base = `/projects/${id}`, items = tabs.map(([to, l]) => ({ to: base + (to && '/' + to), label: l === 'task' ? ctx.level('task') : t(l), icon: ICONS[l], end: !to, ...(l === 'approvals' && asked ? { count: { n: asked, label: t('ap_count', { n: asked }) } } : {}) }));
  usePlace(JSON.stringify([lang, p.name_ar, p.name_en, p.code, items]), { title: nm(p), to: base, parent: { label: t('projects'), to: '/projects' }, groups: [{ items }],
    find: can('task.view') ? { url: ctx.url, code: p.code, link: x => `${base}/task/${x.number}` } : null });
  return (
    <>
      <div className="project-head"><h1>{nm(p)}</h1><bdi className="code">{p.code}</bdi><ProjectStatus status={p.status} /><Tag>{t('role_' + d.role)}</Tag></div>
      {!ctx.editable && <p className="notice">{t('project_readonly')}</p>}
      <CopiedNotice p={ctx} />
      <Routes>
        <Route index element={<Overview p={ctx} />} />
        {can('task.view') && <Route path="structure" element={<Structure p={ctx} />} />}
        {can('task.view') && <Route path="tasks" element={<Tasks p={ctx} />} />}
        {can('task.view') && <Route path="task/:number" element={<Task p={ctx} />} />}
        {can('task.view') && <Route path="board" element={<Board p={ctx} />} />}
        {can('task.view') && <Route path="gantt" element={<Gantt p={ctx} />} />}
        {can('task.view') && <Route path="schedule" element={<Schedule p={ctx} />} />}
        {can('task.view') && <Route path="approvals" element={<Approvals p={ctx} />} />}
        {can('report.export') && <Route path="report" element={<Report p={ctx} />} />}
        {can('task.view') && <Route path="members" element={<Members p={ctx} />} />}
        {can('chat.use') && <Route path="chat/*" element={<Chat p={ctx} />} />}
        {can('audit.view') && <Route path="audit" element={<AuditList url={ctx.url + '/audit'} />} />}
        {can('project.manage') && <Route path="settings" element={<Settings key={p.status} p={ctx} />} />}
        <Route path="*" element={<Navigate to={`/projects/${id}`} replace />} />
      </Routes>
    </>
  );
}

function Overview({ p }) {
  const { t, nm, day } = useI18n();
  const groups = p.groups.filter(g => !g.archived_at);
  return (
    <div className="overview">
      <section className="card summary">
        <h2>{t('progress')}</h2>
        <p className="big"><Pct value={p.pct} /></p>
        <Bar value={p.pct} label={t('progress')} />
        {p.tasks !== undefined && <p className="muted">{t('done_of', { done: p.done, total: p.tasks })}</p>}
        <dl><dt>{t('start_date')}</dt><dd>{day(p.project.start_date)}</dd><dt>{t('due_date')}</dt><dd>{day(p.project.due_date)}</dd>
          {p.test_counts && ['passed', 'failed', 'retest', 'not_tested'].map(s => [<dt key={s}>{t('test_' + s)}</dt>, <dd key={s + 'n'} className="num">{p.test_counts[s] ?? 0}</dd>])}</dl>
        {p.role === 'client' && <p className="muted small">{t('client_note')}</p>}
      </section>
      <section className="card">
        <h2>{p.level('group')}</h2>
        {groups.length ? <ul className="bars">{groups.map(g => <li key={g.id}><span className="row between"><span>{nm(g)}</span><Pct value={g.pct} /></span><Bar value={g.pct} label={nm(g)} /></li>)}</ul>
          : <p className="muted">{t('no_progress')}</p>}
        {p.project.description && <><h2>{t('description')}</h2><p className="pre">{p.project.description}</p></>}
      </section>
    </div>
  );
}

function Settings({ p }) {
  const { t } = useI18n(), { show } = useToast();
  const { id, created_at, ...initial } = p.project;
  const [f, set] = useState(initial);
  const on = k => v => set({ ...f, [k]: v });
  const locked = !p.editable;
  return (<>
    <section className="card narrow">
      <Form onSubmit={async () => {
        await api.patch(p.url, locked ? { status: f.status } : f);
        show(t('saved'));
        await p.reload();
      }}>
        <Select label={t('status')} value={f.status} onChange={on('status')} options={STATUSES.map(s => [s, t('status_' + s)])} />
        <fieldset disabled={locked} className="plain">
          <Input label={t('name_ar')} dir="rtl" required value={f.name_ar} onChange={on('name_ar')} />
          <Input label={t('name_en')} dir="ltr" required value={f.name_en} onChange={on('name_en')} />
          <Input label={t('project_code')} hint={t('code_hint')} dir="ltr" required maxLength={20} value={f.code} onChange={on('code')} />
          <div className="two-col tight">
            <Input label={t('start_date')} type="date" value={f.start_date} onChange={on('start_date')} />
            <Input label={t('due_date')} type="date" value={f.due_date} onChange={on('due_date')} />
          </div>
          <Area label={t('description')} value={f.description} onChange={on('description')} />
          <Check label={t('ap_setting')} value={f.approval_required} onChange={on('approval_required')} /><p className="muted small">{t('ap_setting_hint')}</p>
          <h2>{t('level_names')}</h2><p className="muted">{t('level_names_hint')}</p>
          {LEVELS.map(l => <div className="two-col tight" key={l}>{['ar', 'en'].map(x => (
            <Input key={x} label={`${t(l)} ${t('in_' + x)}`} maxLength={40} dir={x === 'ar' ? 'rtl' : 'ltr'} value={f.labels[`${l}_${x}`]} onChange={v => set({ ...f, labels: { ...f.labels, [`${l}_${x}`]: v } })} />
          ))}</div>)}
        </fieldset>
      </Form>
    </section>
    <WorkingDays p={p} />
  </>);
}
