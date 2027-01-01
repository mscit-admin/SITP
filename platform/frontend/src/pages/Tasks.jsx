import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import CopyTask from '../components/CopyTask.jsx';
import ItemForm, { itemUrl } from '../components/ItemForm.jsx';
import LabelsForm from '../components/LabelsForm.jsx';
import Notes from '../components/Notes.jsx';
import { PendingMark, savedText, WaitNote } from '../components/Requests.jsx';
import SavedFilters, { useSavedFilters } from '../components/SavedFilters.jsx';
import { Labels, MoreFilters, Priority, priorityOptions, REVIEW, STATES, TaskKey, taskUrl, TEST, TypeTag, typeOptions } from '../components/TaskBits.jsx';
import { Check, Confirm, Dialog, Filter, Form, Input, Loaded, Schedule, Select, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

const FILTERS = ['q', 'component', 'assignee', 'priority'], EXTRA = ['type', 'label', 'test', 'review', 'schedule', 'archived'];
const PAGE = 50;

export default function Tasks({ p }) {
  const { t } = useI18n(), saved = useSavedFilters(p, 'list');
  return saved.waiting ? <p className="empty muted">{t('loading')}</p> : <List p={p} saved={saved} />;
}

function List({ p, saved }) {
  const { t, nm, day, errText } = useI18n(), { show, attempt } = useToast(), { user } = useSession();
  const [params] = useSearchParams();
  const get = k => params.get(k) ?? '';
  // filters live in the address, so a filtered list can be bookmarked and Back works
  const setFilter = (k, v) => saved.write(n => { v ? n.set(k, v) : n.delete(k); if (k !== 'offset') n.delete('offset'); }, { replace: k === 'q' });
  const offset = Number(get('offset')) || 0;
  const [search, setSearch] = useState(get('q'));
  const typed = useRef(get('q'));                         // what this field wrote; anything else in the address comes from a saved filter or from Back
  useEffect(() => { if (get('q') !== typed.current) { typed.current = get('q'); setSearch(get('q')); } }, [get('q')]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (search === get('q')) return; const id = setTimeout(() => { typed.current = search; setFilter('q', search); }, 300); return () => clearTimeout(id); }, [search]);   // eslint-disable-line react-hooks/exhaustive-deps

  const list = useLoad(() => api.get(p.url + '/tasks' + qs({ component_id: get('component'), test_status: get('test'), review_status: get('review'), assignee: get('assignee'), schedule: get('schedule'), priority: get('priority'), type: get('type'), label: get('label'), sort: get('sort'), q: get('q'), archived: get('archived'), limit: PAGE, offset })), [p.url, params.toString()]);
  const [form, setForm] = useState(null), [notes, setNotes] = useState(null), [ask, setAsk] = useState(null), [copying, setCopying] = useState(null);
  const labels = useLoad(() => api.get(p.url + '/labels'), [p.url]), labelOptions = (labels.data?.labels ?? []).map(l => [l.id, l.name]);
  const [labelling, setLabelling] = useState(false);
  const members = useLoad(() => api.get(p.url + '/members'), [p.url]);
  const people = (members.data?.members ?? []).filter(m => m.is_active && ['manager', 'member'].includes(m.role)).map(m => [m.user_id, m.full_name]);
  const [refused, setRefused] = useState(0);              // a refused percentage, or one that waits for approval, goes back to what is stored
  const [picked, setPicked] = useState([]), [planning, setPlanning] = useState(false);
  useEffect(() => setPicked([]), [params]);
  const edit = p.can('structure.edit') && p.editable, progress = p.can('task.progress') && p.editable;
  const components = p.groups.filter(g => !g.archived_at).flatMap(g => g.components.filter(c => !c.archived_at).map(c => [c.id, `${nm(g)} › ${nm(c)}`]));
  const changed = async () => { setForm(null); setPicked([]); setAsk(null); await Promise.all([list.reload(), labels.reload(), p.reload()]); };

  const patch = async (task, body) => {
    try {
      const r = await api.patch(itemUrl(p, 'task', task.id), { ...body, version: task.version });
      show(savedText(t, r)); if (r.pending) setRefused(n => n + 1);
    } catch (e) { show(errText(e), true); setRefused(n => n + 1); }
    await changed();                    // also after a refusal: the controls go back to what is stored
  };
  const act = async (task, action) => { if (await attempt(() => api.post(itemUrl(p, 'task', task.id) + '/' + action))) await changed(); else setAsk(null); };

  return (
    <>
      <div className="toolbar fields">
        <SavedFilters of={saved} />
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={search} onChange={e => setSearch(e.target.value)} />
        <Filter label={p.level('component')} value={get('component')} onChange={v => setFilter('component', v)} options={components} />
        <Filter label={t('assignee')} value={get('assignee')} onChange={v => setFilter('assignee', v)} options={[['me', t('mine')], ['none', t('unassigned')], ...saved.choices('assignee', people)]} />
        <Filter label={t('priority')} value={get('priority')} onChange={v => setFilter('priority', v)} options={priorityOptions(t)} />
        <MoreFilters active={EXTRA.filter(get).length} end={edit && <span className="row push"><button className="btn" onClick={() => setLabelling(true)}>{t('manage_labels')}</button><button className="btn primary" disabled={!components.length} onClick={() => setForm({ component_id: Number(get('component')) || components[0][0] })}>{t('add_to', { name: p.level('task') })}</button></span>}>
          <Filter label={t('type')} value={get('type')} onChange={v => setFilter('type', v)} options={typeOptions(t)} />
          <Filter label={t('label')} value={get('label')} onChange={v => setFilter('label', v)} options={labelOptions} />
          <Filter label={t('test_status')} value={get('test')} onChange={v => setFilter('test', v)} options={TEST.map(s => [s, t('test_' + s)])} />
          <Filter label={t('review_status')} value={get('review')} onChange={v => setFilter('review', v)} options={REVIEW.map(s => [s, t('review_' + s)])} />
          <Filter label={t('schedule_state')} value={get('schedule')} onChange={v => setFilter('schedule', v)} options={STATES.map(s => [s, t('s_' + s)])} />
          <Check label={t('show_archived')} value={get('archived')} onChange={v => setFilter('archived', v ? '1' : '')} />
        </MoreFilters>
      </div>
      <WaitNote p={p} />
      <div className="row between list-head">
        <select aria-label={t('order_by')} value={get('sort')} onChange={e => setFilter('sort', e.target.value)}><option value="">{t('order_structure')}</option><option value="priority">{t('order_priority')}</option></select>
        {[...FILTERS, ...EXTRA].some(get) && <button className="link" onClick={() => { setSearch(''); saved.clear(); }}>{t('clear_filters')}</button>}
      </div>
      <Loaded state={list}>{({ total, tasks }) => (tasks.length ? (
        <>
          {picked.length > 0 && <div className="toolbar selection"><span className="num">{t('selected_n', { n: picked.length })}</span><button className="btn primary" onClick={() => setPlanning(true)}>{t('edit_selected')}</button><button className="btn" onClick={() => setPicked([])}>{t('cancel')}</button></div>}
          <div className="table-wrap t-fields"><table>
            <thead><tr>{edit && <th><input type="checkbox" aria-label={t('select_all')} checked={tasks.every(x => x.archived_at || picked.includes(x.id)) && picked.length > 0} onChange={e => setPicked(e.target.checked ? tasks.filter(x => !x.archived_at).map(x => x.id) : [])} /></th>}<th>{p.level('task')}</th><th>{t('assignee')}</th><th>{t('planned_due')}</th><th>{t('percent')}</th><th>{t('test_status')}</th><th>{t('review_status')}</th><th>{t('actions')}</th></tr></thead>
            <tbody>{tasks.map(x => {
              const on = progress && !x.archived_at && (p.can('task.progress.any') || x.assignee_id === user.id), name = nm(x, 'title');
              return (
                <tr key={x.id} className={x.archived_at ? 'dim' : ''}>
                  {edit && <td><input type="checkbox" aria-label={t('select_task', { name })} disabled={!!x.archived_at} checked={picked.includes(x.id)} onChange={e => setPicked(e.target.checked ? [...picked, x.id] : picked.filter(i => i !== x.id))} /></td>}
                  <td className="t-name"><div className="t-meta"><TaskKey code={p.project.code} number={x.number} projectId={p.project.id} /><TypeTag value={x.type} /><Priority value={x.priority} /></div>
                    <Link className="t-title" to={taskUrl(p.project.id, x.number)}>{name}</Link> {x.archived_at && <Tag>{t('archived')}</Tag>}<Labels items={x.labels} /><div className="muted small">{nm(x, 'component')}</div>{x.depends_on.length > 0 && <div className="muted small">{t('depends_on')}: {x.depends_on.map(b => nm(b, 'title')).join(' · ')}</div>}<PendingMark p={p} items={x.pending} /></td>
                  <td>{x.assignee_name ?? <span className="muted">{t('unassigned')}</span>}</td>
                  <td className="nowrap">{x.planned_due && <div>{day(x.planned_due)}</div>}<Schedule s={x.schedule} /></td>
                  <td><Percent key={x.version + '-' + refused} value={x.percent} disabled={!on} label={`${t('percent')}: ${name}`} onSave={v => patch(x, { percent: v })} /></td>
                  <td><select className={'pill t-' + x.test_status} aria-label={`${t('test_status')}: ${name}`} disabled={!on} value={x.test_status} onChange={e => patch(x, { test_status: e.target.value })}>
                    {TEST.map(s => <option key={s} value={s}>{t('test_' + s)}</option>)}</select></td>
                  <td><select className={'pill r-' + x.review_status} aria-label={`${t('review_status')}: ${name}`} disabled={!on} value={x.review_status} onChange={e => patch(x, { review_status: e.target.value })}>
                    {REVIEW.map(s => <option key={s} value={s} disabled={!p.can('task.approve') && ['approved', 'changes_requested'].includes(s)}>{t('review_' + s)}</option>)}</select></td>
                  <td><span className="row">
                    <button className="btn small" onClick={() => setNotes(x)}>{t('notes')} <bdi className="num">{x.notes}</bdi></button>
                    {edit && (x.archived_at ? <button className="btn small" onClick={() => act(x, 'restore')}>{t('restore')}</button>
                      : <><button className="btn small" onClick={() => setForm(x)}>{t('edit')}</button><button className="btn small" onClick={() => setCopying(x)}>{t('copy')}</button><button className="btn small" onClick={() => setAsk(x)}>{t('archive')}</button></>)}
                  </span></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          {total > PAGE && <div className="pager"><button className="btn" disabled={!offset} onClick={() => setFilter('offset', String(Math.max(0, offset - PAGE) || ''))}>{t('previous')}</button>
            <span className="num">{t('page_of', { from: offset + 1, to: offset + tasks.length, total })}</span>
            <button className="btn" disabled={offset + tasks.length >= total} onClick={() => setFilter('offset', String(offset + PAGE))}>{t('next')}</button></div>}
        </>
      ) : <p className="empty muted">{t('no_tasks')}</p>)}</Loaded>
      {form && <ItemForm p={p} level="task" item={form} parents={components} people={withCurrent(people, form)} onClose={() => { setForm(null); labels.reload(); }} onSaved={changed} />}
      {copying && <CopyTask p={p} task={copying} onClose={() => { setCopying(null); labels.reload(); }} onSaved={() => { setCopying(null); changed(); }} />}
      {labelling && <LabelsForm p={p} onClose={() => { setLabelling(false); changed(); }} />}
      {planning && <PlanForm p={p} labels={labelOptions} ids={picked} people={people} onClose={() => setPlanning(false)} onSaved={async r => { setPlanning(false); show(r.pending ? t('ap_plan_sent', { n: r.pending }) : t('plan_done', { n: r.changed })); await changed(); }} />}
      {notes && <Dialog title={`${t('notes')}: ${nm(notes, 'title')}`} onClose={() => { setNotes(null); list.reload(); }}>{notes.description && <p className="pre muted">{notes.description}</p>}<Notes p={p} task={notes} canAdd={progress && !notes.archived_at} />
        <div className="dialog-actions"><button className="btn" onClick={() => { setNotes(null); list.reload(); }}>{t('close')}</button></div></Dialog>}
      {ask && <Confirm title={t('archive_ask', { name: nm(ask, 'title') })} note={t('archive_note')} action={t('archive')} onClose={() => setAsk(null)} onConfirm={() => act(ask, 'archive')} />}
    </>
  );
}

// a disabled assignee stays selectable for the task that already has them
export const withCurrent = (people, x) => (x.assignee_id && !people.some(([id]) => id === x.assignee_id) ? [...people, [x.assignee_id, x.assignee_name]] : people);

function PlanForm({ p, labels, ids, people, onClose, onSaved }) {
  const { t } = useI18n();
  const [f, set] = useState({ assignee_id: '', planned_start: '', planned_due: '', priority: '', type: '', add_label: '' });
  const on = k => v => set({ ...f, [k]: v });
  return (
    <Dialog title={`${t('edit_selected')} (${ids.length})`} onClose={onClose}>
      <p className="muted">{t('plan_hint')}</p>
      <Form onCancel={onClose} onSubmit={async () => {
        const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '').map(([k, v]) => [k, k === 'assignee_id' && v === 'none' ? null : ['assignee_id', 'add_label'].includes(k) ? Number(v) : v]));
        await onSaved(await api.post(p.url + '/tasks/plan', { task_ids: ids, ...body }));
      }}>
        <Select label={t('assignee')} value={f.assignee_id} onChange={on('assignee_id')} options={[['', t('keep')], ['none', t('unassigned')], ...people]} />
        <div className="two-col tight">
          <Input label={t('planned_start')} type="date" value={f.planned_start} onChange={on('planned_start')} />
          <Input label={t('planned_due')} type="date" value={f.planned_due} onChange={on('planned_due')} />
          <Select label={t('type')} value={f.type} onChange={on('type')} options={[['', t('keep')], ...typeOptions(t)]} />
          <Select label={t('priority')} value={f.priority} onChange={on('priority')} options={[['', t('keep')], ...priorityOptions(t)]} />
        </div>
        {labels.length > 0 && <Select label={t('add_label')} value={f.add_label} onChange={on('add_label')} options={[['', t('keep')], ...labels]} />}
      </Form>
    </Dialog>
  );
}

// Saved when the field is left or Enter is pressed, not on every key.
function Percent({ value, disabled, label, onSave }) {
  const [v, set] = useState(String(value));
  const save = () => { const n = Number(v); if (v === '' || !Number.isInteger(n) || n < 0 || n > 100) set(String(value)); else if (n !== value) onSave(n); };
  return <input className="percent" type="number" min={0} max={100} step={1} aria-label={label} disabled={disabled} value={v} onChange={e => set(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}
