import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { Area, Dialog, Field, Form, Input, Select } from './ui.jsx';

const PATHS = { group: 'groups', component: 'components', task: 'tasks' };
const PARENT = { component: 'group_id', task: 'component_id' };
export const itemUrl = (p, level, id) => `${p.url}/${PATHS[level]}${id ? '/' + id : ''}`;

// Adds (item without id) or edits a group, component or task. parents: [id, name] choices of the level above.
export default function ItemForm({ p, level, item, parents, people = [], onClose, onSaved }) {
  const { t, nm } = useI18n();
  const name = level === 'task' ? 'title' : 'name', key = PARENT[level];
  const [f, set] = useState({ [name + '_ar']: item[name + '_ar'] ?? '', [name + '_en']: item[name + '_en'] ?? '', weight: item.weight ?? 1, sort: item.sort ?? 0,
    ...(level === 'task' ? { description: item.description ?? '', assignee_id: item.assignee_id ?? '', planned_start: item.planned_start ?? '', planned_due: item.planned_due ?? '', effort_hours: item.effort_hours ?? '',
      ...(item.id ? { actual_start: item.actual_start ?? '', actual_done: item.actual_done ?? '' } : {}) } : {}), ...(key ? { [key]: item[key] } : {}) });
  const [deps, setDeps] = useState(item.depends_on ?? []);
  const on = k => v => set({ ...f, [k]: v });
  const save = async () => {
    const body = { ...f, weight: Number(f.weight), sort: Number(f.sort), ...(key ? { [key]: Number(f[key]) } : {}),
      ...(level === 'task' ? { assignee_id: Number(f.assignee_id) || null, effort_hours: f.effort_hours === '' ? null : Number(f.effort_hours), depends_on: deps.map(d => d.id) } : {}) };
    if (!item.id) await api.post(itemUrl(p, level), body);
    else await api.patch(itemUrl(p, level, item.id), level === 'task' ? { ...body, version: item.version } : body);
    await onSaved();
  };
  return (
    <Dialog title={item.id ? `${t('edit')}: ${nm(item, name)}` : t('add_to', { name: p.level(level) })} onClose={onClose}>
      <Form onSubmit={save} onCancel={onClose}>
        <Input label={t(name + '_ar')} dir="rtl" required value={f[name + '_ar']} onChange={on(name + '_ar')} />
        <Input label={t(name + '_en')} dir="ltr" required value={f[name + '_en']} onChange={on(name + '_en')} />
        {level === 'task' && <Area label={t('description')} value={f.description} onChange={on('description')} />}
        {key && <Select label={t('parent')} value={f[key]} onChange={on(key)} options={parents} />}
        {level === 'task' && <>
          <Select label={t('assignee')} value={f.assignee_id} onChange={on('assignee_id')} options={[['', t('unassigned')], ...people]} />
          <div className="two-col tight">
            <Input label={t('planned_start')} type="date" value={f.planned_start} onChange={on('planned_start')} />
            <Input label={t('planned_due')} type="date" value={f.planned_due} onChange={on('planned_due')} />
            {item.id && <Input label={t('actual_start')} type="date" value={f.actual_start} onChange={on('actual_start')} />}
            {item.id && <Input label={t('actual_done')} type="date" value={f.actual_done} onChange={on('actual_done')} />}
          </div>
          <Dependencies p={p} self={item.id} value={deps} onChange={setDeps} />
          <Input label={t('effort_hours')} type="number" min={0} max={100000} step="0.1" value={f.effort_hours} onChange={on('effort_hours')} /></>}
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
      {free && <div className="pick found">{free.length ? free.map(x => <button type="button" key={x.id} className="link" onClick={() => { onChange([...value, { id: x.id, title_ar: x.title_ar, title_en: x.title_en }]); setQ(''); }}>+ {nm(x, 'title')} <span className="muted small">{nm(x, 'component')}</span></button>) : <span className="muted">{t('no_matches')}</span>}</div>}
      {value.length > 0 && <ul className="chips">{value.map(x => <li key={x.id}>{nm(x, 'title')} <button type="button" className="link" aria-label={t('remove_dep', { name: nm(x, 'title') })} onClick={() => onChange(value.filter(v => v.id !== x.id))}>×</button></li>)}</ul>}
    </>
  );
}
