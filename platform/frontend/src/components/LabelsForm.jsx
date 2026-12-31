import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { COLORS, Label } from './TaskBits.jsx';
import { Confirm, Dialog, Form, Input, Loaded, Select, useLoad, useToast } from './ui.jsx';

// Adds, renames, recolours and deletes the labels of a project. Each change is saved by itself.
// The keys give each view a dialog of its own: closing one natively (Esc) would leave a shared one closed.
export default function LabelsForm({ p, onClose }) {
  const { t } = useI18n(), { attempt, show } = useToast();
  const state = useLoad(() => api.get(p.url + '/labels'), [p.url]);
  const [form, setForm] = useState(null), [ask, setAsk] = useState(null);
  const remove = async () => { await attempt(() => api.del(`${p.url}/labels/${ask.id}`)); setAsk(null); await state.reload(); };
  if (ask) return <Confirm title={t('delete_label_ask', { name: ask.name })} note={t('delete_label_note', { n: ask.tasks })} action={t('delete')} onClose={() => setAsk(null)} onConfirm={remove} />;
  if (form) return (
    <Dialog key="form" title={form.id ? t('edit_label') : t('new_label')} onClose={() => setForm(null)}>
      <Form onCancel={() => setForm(null)} onSubmit={async () => {
        const body = { name: form.name, color: form.color };
        await (form.id ? api.patch(`${p.url}/labels/${form.id}`, body) : api.post(p.url + '/labels', body));
        show(t('saved')); setForm(null); await state.reload();
      }}>
        <Input label={t('label_name')} dir="auto" required maxLength={40} value={form.name} onChange={name => setForm({ ...form, name })} />
        <Select label={t('field_label_color')} value={form.color} onChange={color => setForm({ ...form, color })} options={COLORS.map(c => [c, t('color_' + c)])} />
        <p><Label item={{ ...form, name: form.name.trim() || t('label_name') }} /></p>
      </Form>
    </Dialog>
  );
  return (
    <Dialog key="list" title={t('manage_labels')} onClose={onClose}>
      <Loaded state={state}>{({ labels }) => (
        <>
          {labels.length ? <ul className="label-edit">{labels.map(l => (
            <li key={l.id}><Label item={l} /><span className="muted small">{t('label_tasks', { n: l.tasks })}</span>
              <span className="row"><button className="btn small" aria-label={`${t('edit')}: ${l.name}`} onClick={() => setForm(l)}>{t('edit')}</button>
                <button className="btn small" aria-label={`${t('delete')}: ${l.name}`} onClick={() => setAsk(l)}>{t('delete')}</button></span></li>
          ))}</ul> : <p className="muted">{t('no_labels')}</p>}
          <div className="dialog-actions"><button className="btn" onClick={onClose}>{t('close')}</button><button className="btn primary" onClick={() => setForm({ name: '', color: nextColor(labels) })}>{t('new_label')}</button></div>
        </>
      )}</Loaded>
    </Dialog>
  );
}

// the colour used least so far, so new labels can be told apart
export const nextColor = labels => { const n = c => labels.filter(l => l.color === c).length; return [...COLORS.slice(1), COLORS[0]].reduce((a, c) => (n(c) < n(a) ? c : a)); };
