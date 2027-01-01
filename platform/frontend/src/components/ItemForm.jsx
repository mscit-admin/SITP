import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { AwayNote, useAway } from './Away.jsx';
import { savedText } from './Requests.jsx';
import { nextColor } from './LabelsForm.jsx';
import { priorityOptions, typeOptions } from './TaskBits.jsx';
import { Area, Dialog, Field, Form, Input, Select, useLoad, useToast } from './ui.jsx';

const PATHS = { group: 'groups', component: 'components', task: 'tasks' };
const PARENT = { component: 'group_id', task: 'component_id' };
export const itemUrl = (p, level, id) => `${p.url}/${PATHS[level]}${id ? '/' + id : ''}`;

// Adds (item without id) or edits a group, component or task; a copied task (components/CopyTask.jsx) is an added one with values,
// its checklist (texts) and the title of the form. onSaved(what the server answered). parents: [id, name] choices of the level above.
export default function ItemForm({ p, level, item, parents, people = [], onClose, onSaved }) {
  const { t, nm } = useI18n(), { show } = useToast();
  const name = level === 'task' ? 'title' : 'name', key = PARENT[level];
  const [f, set] = useState({ [name + '_ar']: item[name + '_ar'] ?? '', [name + '_en']: item[name + '_en'] ?? '', weight: item.weight ?? 1, sort: item.sort ?? 0,
    ...(level === 'task' ? { description: item.description ?? '', assignee_id: item.assignee_id ?? '', planned_start: item.planned_start ?? '', planned_due: item.planned_due ?? '', effort_hours: item.effort_hours ?? '', priority: item.priority ?? 'normal', type: item.type ?? 'task',
      ...(item.id ? { actual_start: item.actual_start ?? '', actual_done: item.actual_done ?? '' } : {}) } : {}), ...(key ? { [key]: item[key] } : {}) });
  const [deps, setDeps] = useState(item.depends_on ?? []), [labels, setLabels] = useState(item.labels ?? []), [items, setItems] = useState(item.checklist?.join('\n'));
  const on = k => v => set({ ...f, [k]: v }), away = useAway(p);
  const ids = ls => ls.map(l => l.id).sort((a, b) => a - b), relabelled = String(ids(labels)) !== String(ids(item.id ? item.labels ?? [] : []));
  const save = async () => {
    const body = { ...f, weight: Number(f.weight), sort: Number(f.sort), ...(key ? { [key]: Number(f[key]) } : {}),
      ...(level === 'task' ? { assignee_id: Number(f.assignee_id) || null, effort_hours: f.effort_hours === '' ? null : Number(f.effort_hours), depends_on: deps.map(d => d.id), ...(relabelled ? { labels: ids(labels) } : {}) } : {}) };
    if (items !== undefined) body.checklist = items.split('\n').map(x => x.trim()).filter(Boolean);
    let saved;
    if (!item.id) saved = await api.post(itemUrl(p, level), body);
    else { const r = await api.patch(itemUrl(p, level, item.id), level === 'task' ? { ...body, version: item.version } : body); if (r.pending) show(savedText(t, r)); }
    await onSaved(saved);
  };
  return (
    <Dialog title={item.formTitle ?? (item.id ? `${t('edit')}: ${nm(item, name)}` : t('add_to', { name: p.level(level) }))} onClose={onClose}>
      <Form onSubmit={save} onCancel={onClose}>
        <Input label={t(name + '_ar')} dir="rtl" required value={f[name + '_ar']} onChange={on(name + '_ar')} />
        <Input label={t(name + '_en')} dir="ltr" required value={f[name + '_en']} onChange={on(name + '_en')} />
        {level === 'task' && <Area label={t('description')} value={f.description} onChange={on('description')} />}
        {key && <Select label={t('parent')} value={f[key]} onChange={on(key)} options={parents} />}
        {level === 'task' && <>
          <div className="two-col tight">
            <Select label={t('type')} value={f.type} onChange={on('type')} options={typeOptions(t)} />
            <Select label={t('priority')} value={f.priority} onChange={on('priority')} options={priorityOptions(t)} />
          </div>
          <LabelPick p={p} value={labels} onChange={setLabels} />
          <Select label={t('assignee')} value={f.assignee_id} onChange={on('assignee_id')} options={[['', t('unassigned')], ...people]} />
          <div className="two-col tight">
            <Input label={t('planned_start')} type="date" value={f.planned_start} onChange={on('planned_start')} />
            <Input label={t('planned_due')} type="date" value={f.planned_due} onChange={on('planned_due')} />
            {item.id && <Input label={t('actual_start')} type="date" value={f.actual_start} onChange={on('actual_start')} />}
            {item.id && <Input label={t('actual_done')} type="date" value={f.actual_done} onChange={on('actual_done')} />}
          </div>
          <AwayNote items={away.during(f.assignee_id, f.planned_start, f.planned_due)} name={people.find(([v]) => v === Number(f.assignee_id))?.[1]} />
          <Dependencies p={p} self={item.id} value={deps} onChange={setDeps} />
          <Input label={t('effort_hours')} type="number" min={0} max={100000} step="0.1" value={f.effort_hours} onChange={on('effort_hours')} />
          {items !== undefined && <Area label={`${t('chk_title')} (${t('ct_lines')})`} dir="auto" value={items} onChange={setItems} />}</>}
        <div className="two-col tight">
          <Input label={t('weight')} hint={t('weight_hint')} type="number" min={0} max={100000} step="0.01" required value={f.weight} onChange={on('weight')} />
          <Input label={t('sort')} type="number" min={-100000} max={100000} step={1} required value={f.sort} onChange={on('sort')} />
        </div>
      </Form>
    </Dialog>
  );
}

// Chosen tasks, and a search to add more.
function Dependencies({ p, self, value, onChange }) {
  const { t, nm } = useI18n();
  const [q, setQ] = useState(''), [found, setFound] = useState(null);
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return; }
    let live = true;
    const id = setTimeout(() => api.get(p.url + '/tasks' + qs({ q: q.trim(), limit: 10 })).then(r => live && setFound(r.tasks), () => live && setFound([])), 300);
    return () => { live = false; clearTimeout(id); };
  }, [q, p.url]);
  const free = found?.filter(x => x.id !== self && !value.some(v => v.id === x.id));
  return (
    <>
      <Field label={t('depends_on')} hint={t('depends_hint')}>{id => <input id={id} type="search" placeholder={t('find_task')} value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />}</Field>
      {free && <div className="pick found">{free.length ? free.map(x => <button type="button" key={x.id} className="link" onClick={() => { onChange([...value, { id: x.id, title_ar: x.title_ar, title_en: x.title_en }]); setQ(''); }}>+ <bdi className="muted small" dir="ltr">{p.project.code}-{x.number}</bdi> {nm(x, 'title')} <span className="muted small">{nm(x, 'component')}</span></button>) : <span className="muted">{t('no_matches')}</span>}</div>}
      {value.length > 0 && <ul className="chips">{value.map(x => <li key={x.id}>{nm(x, 'title')} <button type="button" className="link" aria-label={t('remove_dep', { name: nm(x, 'title') })} onClick={() => onChange(value.filter(v => v.id !== x.id))}>×</button></li>)}</ul>}
    </>
  );
}

const MAX_LABELS = 20;                                   // as in services/labels.js
// The labels of the project as switches, and a new one from the text of the search. It is added to the project at once.
function LabelPick({ p, value, onChange }) {
  const { t, errText } = useI18n();
  const state = useLoad(() => api.get(p.url + '/labels'), [p.url]);
  const [q, setQ] = useState(''), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const all = state.data?.labels ?? value, text = q.trim(), low = text.toLowerCase(), has = l => value.some(v => v.id === l.id), full = value.length >= MAX_LABELS;
  const same = all.find(l => l.name.toLowerCase() === low), shown = all.filter(l => has(l) || l.name.toLowerCase().includes(low));
  const toggle = l => { onChange(has(l) ? value.filter(v => v.id !== l.id) : [...value, { id: l.id, name: l.name, color: l.color }]); setQ(''); };
  const add = async () => {
    if (busy || full) return;
    if (same) { if (!has(same)) toggle(same); else setQ(''); return; }
    setBusy(true); setError(null);
    try { toggle(await api.post(p.url + '/labels', { name: text, color: nextColor(all) })); } catch (e) { setError(e); } finally { setBusy(false); }
    await state.reload();
  };
  return (
    <>
      <Field label={t('labels')}>{id => <input id={id} type="search" dir="auto" maxLength={40} placeholder={t('find_label')} value={q} onChange={e => { setQ(e.target.value); setError(null); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (text && state.data) add(); } }} />}</Field>
      {(shown.length > 0 || text) && <div className="label-pick"><ul>
        {shown.map(l => <li key={l.id}><button type="button" className={'label c-' + l.color} aria-pressed={has(l)} disabled={full && !has(l)} onClick={() => toggle(l)}>{has(l) && '✓ '}<bdi>{l.name}</bdi></button></li>)}
        {text && !same && state.data && <li><button type="button" className="link" disabled={busy || full} onClick={add}>+ {t('add_label_named', { name: text })}</button></li>}
      </ul></div>}
      {(error ?? state.error) && <p className="form-error" role="alert">{errText(error ?? state.error)}</p>}
      {full && <p className="muted small">{t('err_too_many_labels', { max: MAX_LABELS })}</p>}
    </>
  );
}
