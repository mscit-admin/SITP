import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { Area, Dialog, Form, Input, Select } from './ui.jsx';

const PATHS = { group: 'groups', component: 'components', task: 'tasks' };
const PARENT = { component: 'group_id', task: 'component_id' };
export const itemUrl = (p, level, id) => `${p.url}/${PATHS[level]}${id ? '/' + id : ''}`;

// Adds (item without id) or edits a group, component or task. parents: [id, name] choices of the level above.
export default function ItemForm({ p, level, item, parents, people = [], onClose, onSaved }) {
  const { t, nm } = useI18n();
  const name = level === 'task' ? 'title' : 'name', key = PARENT[level];
  const [f, set] = useState({ [name + '_ar']: item[name + '_ar'] ?? '', [name + '_en']: item[name + '_en'] ?? '', weight: item.weight ?? 1, sort: item.sort ?? 0,
    ...(level === 'task' ? { description: item.description ?? '', assignee_id: item.assignee_id ?? '', planned_start: item.planned_start ?? '', planned_due: item.planned_due ?? '',
      ...(item.id ? { actual_start: item.actual_start ?? '', actual_done: item.actual_done ?? '' } : {}) } : {}), ...(key ? { [key]: item[key] } : {}) });
  const on = k => v => set({ ...f, [k]: v });
  const save = async () => {
    const body = { ...f, weight: Number(f.weight), sort: Number(f.sort), ...(key ? { [key]: Number(f[key]) } : {}),
      ...(level === 'task' ? { assignee_id: Number(f.assignee_id) || null } : {}) };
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
          </div></>}
        <div className="two-col tight">
          <Input label={t('weight')} hint={t('weight_hint')} type="number" min={0} max={100000} step="0.01" required value={f.weight} onChange={on('weight')} />
          <Input label={t('sort')} type="number" min={-100000} max={100000} step={1} required value={f.sort} onChange={on('sort')} />
        </div>
      </Form>
    </Dialog>
  );
}
