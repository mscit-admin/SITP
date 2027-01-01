import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AwayNote, useAway } from '../components/Away.jsx';
import Attachments from '../components/Attachments.jsx';
import Checklist from '../components/Checklist.jsx';
import CopyTask from '../components/CopyTask.jsx';
import ItemForm, { itemUrl } from '../components/ItemForm.jsx';
import Notes from '../components/Notes.jsx';
import { PendingCard, savedText, WaitNote } from '../components/Requests.jsx';
import { Labels, Priority, TaskKey, TypeTag } from '../components/TaskBits.jsx';
import { useWeek } from '../components/WorkingDays.jsx';
import WatchButton from '../components/WatchButton.jsx';
import { Confirm, Field, Loaded, Pct, Schedule, Select, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useBranding } from '../lib/branding.jsx';
import { useSession } from '../lib/session.jsx';
import '../styles/task-detail.css';
import { withCurrent } from './Tasks.jsx';

const TEST = ['not_tested', 'passed', 'failed', 'retest'];
const REVIEW = ['not_reviewed', 'in_review', 'changes_requested', 'approved'];

// One task on a page of its own: /projects/:id/task/:number
export default function Task({ p }) {
  const { number } = useParams();
  return <Page key={`${p.url}/${number}`} p={p} number={number} />;
}

function Page({ p, number }) {
  const { t, nm, errText } = useI18n(), { show, attempt } = useToast(), { ready } = useBranding();
  const state = useLoad(() => api.get(`${p.url}/tasks/number/${encodeURIComponent(number)}`), []);
  const task = state.data?.task, name = nm(task, 'title'), app = t('app');
  const [form, setForm] = useState(null), [ask, setAsk] = useState(false), [noted, setNoted] = useState(0), [copying, setCopying] = useState(false), navigate = useNavigate();
  // the provider of the language sets the title too, and its effect runs after this one
  useEffect(() => {
    const id = setTimeout(() => { if (name) document.title = `${p.project.code}-${number} ${name} · ${app}`; });
    return () => { clearTimeout(id); document.title = app; };
  }, [p.project.code, number, name, app, ready]);

  const reload = () => Promise.all([state.reload(), p.reload()]);
  // One change after the other. `own`: a change made before the page showed the result of the last one is not a conflict with it.
  const queue = useRef(Promise.resolve()), own = useRef({});
  const patch = body => {
    const seen = task.version;
    return (queue.current = queue.current.then(async () => {
      try { const r = await api.patch(itemUrl(p, 'task', task.id), { ...body, version: own.current[seen] ?? seen }); if (!r.pending) own.current[seen] = r.version; show(savedText(t, r)); } catch (e) { show(errText(e), true); }
      await reload();                    // also after a refusal: the page shows what is stored
    }));
  };
  const act = async action => { await attempt(() => api.post(itemUrl(p, 'task', task.id) + '/' + action)); setAsk(false); await reload(); };

  const back = <Link to={`/projects/${p.id}/tasks`}>{t('td_back')}</Link>;
  if (state.error?.status === 404) return <div className="empty" role="alert"><p>{t('td_not_found', { key: `${p.project.code}-${number}` })}</p>{back}</div>;
  return (
    <Loaded state={state}>{() => {
      const edit = p.can('structure.edit') && p.editable;
      return (
        <div className="td">
          <p className="td-back">{back}</p>
          <div className="td-title">
            <div className="row"><TaskKey code={p.project.code} number={task.number} projectId={p.id} /><TypeTag value={task.type} /><Priority value={task.priority} /><Labels items={task.labels ?? []} />{task.archived_at && <Tag>{t('archived')}</Tag>}</div>
            <h2 dir="auto">{name}</h2>
            {edit && <div className="row">{task.archived_at ? <button className="btn" onClick={() => act('restore')}>{t('restore')}</button>
              : <><button className="btn primary" onClick={() => setForm(task)}>{t('edit')}</button><button className="btn" onClick={() => setCopying(true)}>{t('copy')}</button><button className="btn" onClick={() => setAsk(true)}>{t('archive')}</button></>}</div>}
            <WatchButton p={p} task={task} stamp={noted} />
          </div>
          {!task.archived_at && <WaitNote p={p} />}
          <PendingCard p={p} task={task} onDone={reload} />
          <Body p={p} task={task} patch={patch} onNote={() => setNoted(n => n + 1)} />
          {form && <EditForm p={p} task={form} onClose={() => { setForm(null); reload(); }} />}
          {copying && <CopyTask p={p} task={task} onClose={() => setCopying(false)} onSaved={x => { p.reload(); navigate(`/projects/${p.id}/task/${x.number}`); }} />}
          {ask && <Confirm title={t('archive_ask', { name })} note={t('archive_note')} action={t('archive')} onClose={() => setAsk(false)} onConfirm={() => act('archive')} />}
        </div>
      );
    }}</Loaded>
  );
}

function Body({ p, task, patch, onNote }) {
  const { t, nm, day, time } = useI18n(), { user } = useSession(), week = useWeek(), off = task.schedule.remaining !== null && task.days_off;
  const open = p.editable && !task.archived_at, mine = p.can('task.progress.any') || task.assignee_id === user.id, approve = p.can('task.approve');
  const on = open && p.can('task.progress') && mine;
  // the share of the checklist is offered only where the server would take it
  const allowed = n => task.test_status !== 'passed' && (approve || task.review_status !== 'approved' || n >= task.percent);
  const group = p.groups.find(g => g.components.some(c => c.id === task.component_id)), away = useAway(p);
  return (
    <div className="td-cols">
      <div className="td-main">
        <section className="card"><h2>{t('description')}</h2>{task.description ? <p className="pre td-text" dir="auto">{task.description}</p> : <p className="muted td-text">{t('td_no_description')}</p>}</section>
        <Checklist p={p} task={task} canEdit={on || (open && p.can('structure.edit'))} onPercent={on ? n => patch({ percent: n }) : null} allowed={allowed} />
        <Attachments p={p} task={task} canAdd={open && p.can('task.progress')} />
        <section className="card"><h2>{t('notes')}</h2><Notes p={p} task={task} canAdd={open && p.can('task.progress')} onAdded={onNote} /></section>
      </div>
      <aside className="td-side" aria-label={t('details')}>
        {task.percent < 100 && <AwayNote items={away.during(task.assignee_id, task.planned_start, task.planned_due)} />}
        <div className="card td-state">
          <Percent value={task.percent} disabled={!on} onSave={n => patch({ percent: n })} />
          <Select label={t('test_status')} className={'pill t-' + task.test_status} disabled={!on} value={task.test_status} onChange={v => patch({ test_status: v })} options={TEST.map(s => [s, t('test_' + s)])} />
          <Field label={t('review_status')}>{id => <select id={id} className={'pill r-' + task.review_status} disabled={!on} value={task.review_status} onChange={e => patch({ review_status: e.target.value })}>
            {REVIEW.map(s => <option key={s} value={s} disabled={!approve && ['approved', 'changes_requested'].includes(s)}>{t('review_' + s)}</option>)}</select>}</Field>
        </div>
        <dl className="card">
          <dt>{t('assignee')}</dt><dd>{task.assignee_name ? <bdi>{task.assignee_name}</bdi> : <span className="muted">{t('unassigned')}</span>}</dd>
          <dt>{t('schedule_state')}</dt><dd><Schedule s={task.schedule} />{off && <div className="muted small">{off.by === 'person' ? t('wd_by_person', { name: task.assignee_name, days: week(off.weekend) }) : t('wd_by_project')}</div>}</dd>
          {['planned_start', 'planned_due', 'actual_start', 'actual_done'].map(k => [<dt key={k}>{t(k)}</dt>, <dd key={k + 'v'}>{day(task[k])}</dd>])}
          <dt>{t('effort_hours')}</dt><dd className="num">{task.effort_hours ?? '—'}</dd>
          <dt>{p.level('component')}</dt><dd>{group && <>{nm(group)} › </>}<Link to={`/projects/${p.id}/tasks?component=${task.component_id}`}>{nm(task, 'component')}</Link></dd>
          <dt>{t('depends_on')}</dt><dd>{task.depends_on.length ? <Dependencies p={p} items={task.depends_on} /> : '—'}</dd>
          <dt>{t('td_updated')}</dt><dd>{time(task.updated_at)}</dd>
          {task.archived_at && <><dt>{t('td_archived_at')}</dt><dd>{time(task.archived_at)}</dd></>}
        </dl>
      </aside>
    </div>
  );
}

// The task names its dependencies without their numbers; the plan of the project has these, and how far each one is.
function Dependencies({ p, items }) {
  const { nm } = useI18n();
  const plan = useLoad(() => api.get(p.url + '/plan'), [p.url, items.map(x => x.id).join()]);
  return <ul className="td-deps">{items.map(x => {
    const known = plan.data?.tasks.find(y => y.id === x.id);
    return <li key={x.id}>{known ? <><TaskKey code={p.project.code} number={known.number} projectId={p.id} /> <Link to={`/projects/${p.id}/task/${known.number}`} dir="auto">{nm(x, 'title')}</Link> <span className="muted"><Pct value={known.percent} /></span></> : <span dir="auto">{nm(x, 'title')}</span>}</li>;
  })}</ul>;
}

function EditForm({ p, task, onClose }) {
  const { nm } = useI18n(), members = useLoad(() => api.get(p.url + '/members'), [p.url]);
  const people = (members.data?.members ?? []).filter(m => m.is_active && ['manager', 'member'].includes(m.role)).map(m => [m.user_id, m.full_name]);
  const parents = p.groups.filter(g => !g.archived_at).flatMap(g => g.components.filter(c => !c.archived_at).map(c => [c.id, `${nm(g)} › ${nm(c)}`]));
  // closing reloads the page, also after a refused save: the next try starts from the newest version
  return <ItemForm p={p} level="task" item={task} parents={parents} people={withCurrent(people, task)} onClose={onClose} onSaved={onClose} />;
}

// Saved when the field is left or Enter is pressed, like in the list. What is typed stays until it is saved or refused.
function Percent({ value, disabled, onSave }) {
  const { t } = useI18n(), [typed, set] = useState(null);
  const save = async () => {
    const n = Number(typed);
    if (typed && Number.isInteger(n) && n >= 0 && n <= 100 && n !== value) await onSave(n);
    set(now => (now === typed ? null : now));
  };
  return <Field label={t('percent')}>{id => <input id={id} type="number" min={0} max={100} step={1} disabled={disabled} value={typed ?? value} onChange={e => set(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />}</Field>;
}
