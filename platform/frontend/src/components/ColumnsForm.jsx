import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { Confirm, Dialog, Form, Input, Select, useToast } from './ui.jsx';

const STAGES = ['todo', 'doing', 'review', 'done'];
let fresh = 0;

// Adds, renames, orders and removes the board columns of a project. Everything is saved together.
export default function ColumnsForm({ p, d, onClose, onSaved }) {
  const { t, nm } = useI18n(), { attempt } = useToast();
  const [rows, set] = useState(d.columns), [ask, setAsk] = useState(false);
  const put = async columns => { await api.put(p.url + '/board/columns', { columns, revision: d.columns_revision }); await onSaved(); };
  const edit = (i, change) => set(rows.map((c, n) => (n === i ? { ...c, ...change } : c)));
  const swap = (i, j) => set(rows.map((c, n) => (n === i ? rows[j] : n === j ? rows[i] : c)));
  const label = c => nm(c) || t('stage_' + c.stage);
  const leaving = d.columns.filter(c => !rows.some(x => x.key === c.key)).map(c => ({ c, n: d.tasks.filter(x => x.column === c.key).length })).filter(x => x.n);
  if (ask) return <Confirm title={t('standard_columns_ask')} note={t('standard_columns_note')} action={t('confirm')} onClose={() => setAsk(false)} onConfirm={() => attempt(() => put(null))} />;
  return (
    <Dialog title={t('edit_columns')} onClose={onClose}>
      <p className="muted small">{t('columns_hint')}</p>
      <Form onCancel={onClose} onSubmit={() => put(rows.map(({ id, stage, name_ar, name_en }) => ({ ...(id ? { id } : {}), stage, name_ar, name_en })))}>
        <ol className="col-edit">{rows.map((c, i) => (
          <li key={c.key}>
            <Input label={t('name_ar')} dir="rtl" required maxLength={40} value={c.name_ar} onChange={v => edit(i, { name_ar: v })} />
            <Input label={t('name_en')} dir="ltr" maxLength={40} value={c.name_en} onChange={v => edit(i, { name_en: v })} />
            <Select label={t('stage')} disabled={!c.isNew} value={c.stage} onChange={v => edit(i, { stage: v })} options={STAGES.map(s => [s, t('stage_' + s)])} />
            <span className="row">
              <button type="button" className="btn small" aria-label={t('column_up', { name: label(c) })} disabled={!i} onClick={() => swap(i, i - 1)}>↑</button>
              <button type="button" className="btn small" aria-label={t('column_down', { name: label(c) })} disabled={i === rows.length - 1} onClick={() => swap(i, i + 1)}>↓</button>
              <button type="button" className="btn small" aria-label={t('column_remove', { name: label(c) })} disabled={rows.filter(x => x.stage === c.stage).length < 2} onClick={() => set(rows.filter(x => x !== c))}>{t('remove')}</button>
            </span>
          </li>
        ))}</ol>
        <div className="row between">
          <button type="button" className="btn" disabled={rows.length >= 12} onClick={() => set([...rows, { key: 'new' + ++fresh, isNew: true, stage: 'doing', name_ar: '', name_en: '' }])}>{t('add_column')}</button>
          {d.columns[0].id && <button type="button" className="link" onClick={() => setAsk(true)}>{t('standard_columns')}</button>}
        </div>
        {leaving.map(({ c, n }) => <p key={c.key} className="notice small">{t('column_moves', { n, name: label(c), to: label(rows.find(x => x.stage === c.stage)) })}</p>)}
      </Form>
    </Dialog>
  );
}
