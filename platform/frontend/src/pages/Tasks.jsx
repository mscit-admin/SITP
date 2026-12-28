import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import ItemForm, { itemUrl } from '../components/ItemForm.jsx';
import { Check, Confirm, Dialog, Form, Area, Loaded, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';

const TEST = ['not_tested', 'passed', 'failed', 'retest'];
const REVIEW = ['not_reviewed', 'in_review', 'changes_requested', 'approved'];
const PAGE = 50;

export default function Tasks({ p }) {
  const { t, nm, errText } = useI18n(), { show, attempt } = useToast();
  const [params, setParams] = useSearchParams();
  const get = k => params.get(k) ?? '';
  // filters live in the address, so a filtered list can be bookmarked and Back works
  const setFilter = (k, v) => setParams(q => { const n = new URLSearchParams(q); v ? n.set(k, v) : n.delete(k); if (k !== 'offset') n.delete('offset'); return n; }, { replace: k === 'q' });
  const offset = Number(get('offset')) || 0;
  const [search, setSearch] = useState(get('q'));
  useEffect(() => { if (search === get('q')) return; const id = setTimeout(() => setFilter('q', search), 300); return () => clearTimeout(id); }, [search]);   // eslint-disable-line react-hooks/exhaustive-deps

  const list = useLoad(() => api.get(p.url + '/tasks' + qs({ component_id: get('component'), test_status: get('test'), review_status: get('review'), q: get('q'), archived: get('archived'), limit: PAGE, offset })), [p.url, params.toString()]);
  const [form, setForm] = useState(null), [notes, setNotes] = useState(null), [ask, setAsk] = useState(null);
  const edit = p.can('structure.edit') && p.editable, progress = p.can('task.progress') && p.editable;
  const components = p.groups.filter(g => !g.archived_at).flatMap(g => g.components.filter(c => !c.archived_at).map(c => [c.id, `${nm(g)} › ${nm(c)}`]));
  const changed = async () => { setForm(null); setAsk(null); await Promise.all([list.reload(), p.reload()]); };

  const patch = async (task, body) => {
    try { await api.patch(itemUrl(p, 'task', task.id), { ...body, version: task.version }); show(t('saved')); } catch (e) { show(errText(e), true); }
    await changed();                    // also after a refusal: the controls go back to what is stored
  };
  const act = async (task, action) => { if (await attempt(() => api.post(itemUrl(p, 'task', task.id) + '/' + action))) await changed(); else setAsk(null); };

  return (
    <>
      <div className="toolbar">
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={search} onChange={e => setSearch(e.target.value)} />
        <Filter label={p.level('component')} value={get('component')} onChange={v => setFilter('component', v)} options={components} />
        <Filter label={t('test_status')} value={get('test')} onChange={v => setFilter('test', v)} options={TEST.map(s => [s, t('test_' + s)])} />
        <Filter label={t('review_status')} value={get('review')} onChange={v => setFilter('review', v)} options={REVIEW.map(s => [s, t('review_' + s)])} />
        <Check label={t('show_archived')} value={get('archived')} onChange={v => setFilter('archived', v ? '1' : '')} />
        {edit && <button className="btn primary push" disabled={!components.length} onClick={() => setForm({ component_id: Number(get('component')) || components[0][0] })}>{t('add_to', { name: p.level('task') })}</button>}
      </div>
      <Loaded state={list}>{({ total, tasks }) => (tasks.length ? (
        <>
          <div className="table-wrap"><table>
            <thead><tr><th>{p.level('task')}</th><th>{t('percent')}</th><th>{t('test_status')}</th><th>{t('review_status')}</th><th>{t('actions')}</th></tr></thead>
            <tbody>{tasks.map(x => {
              const on = progress && !x.archived_at, name = nm(x, 'title');
              return (
                <tr key={x.id} className={x.archived_at ? 'dim' : ''}>
                  <td><strong>{name}</strong> {x.archived_at && <Tag>{t('archived')}</Tag>}<div className="muted small">{nm(x, 'component')}</div></td>
                  <td><Percent key={x.version} value={x.percent} disabled={!on} label={`${t('percent')}: ${name}`} onSave={v => patch(x, { percent: v })} /></td>
                  <td><select className={'pill t-' + x.test_status} aria-label={`${t('test_status')}: ${name}`} disabled={!on} value={x.test_status} onChange={e => patch(x, { test_status: e.target.value })}>
                    {TEST.map(s => <option key={s} value={s}>{t('test_' + s)}</option>)}</select></td>
                  <td><select className={'pill r-' + x.review_status} aria-label={`${t('review_status')}: ${name}`} disabled={!on} value={x.review_status} onChange={e => patch(x, { review_status: e.target.value })}>
                    {REVIEW.map(s => <option key={s} value={s} disabled={!p.can('task.approve') && ['approved', 'changes_requested'].includes(s)}>{t('review_' + s)}</option>)}</select></td>
                  <td><span className="row">
                    <button className="btn small" onClick={() => setNotes(x)}>{t('notes')} <bdi className="num">{x.notes}</bdi></button>
                    {edit && (x.archived_at ? <button className="btn small" onClick={() => act(x, 'restore')}>{t('restore')}</button>
                      : <><button className="btn small" onClick={() => setForm(x)}>{t('edit')}</button><button className="btn small" onClick={() => setAsk(x)}>{t('archive')}</button></>)}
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
      {form && <ItemForm p={p} level="task" item={form} parents={components} onClose={() => setForm(null)} onSaved={changed} />}
      {notes && <Notes p={p} task={notes} canAdd={progress && !notes.archived_at} onClose={() => { setNotes(null); list.reload(); }} />}
      {ask && <Confirm title={t('archive_ask', { name: nm(ask, 'title') })} note={t('archive_note')} action={t('archive')} onClose={() => setAsk(null)} onConfirm={() => act(ask, 'archive')} />}
    </>
  );
}

const Filter = ({ label, value, onChange, options }) => {
  const { t } = useI18n();
  return <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}><option value="">{label}: {t('all')}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
};

// Saved when the field is left or Enter is pressed, not on every key.
function Percent({ value, disabled, label, onSave }) {
  const [v, set] = useState(String(value));
  const save = () => { const n = Number(v); if (v === '' || !Number.isInteger(n) || n < 0 || n > 100) set(String(value)); else if (n !== value) onSave(n); };
  return <input className="percent" type="number" min={0} max={100} step={1} aria-label={label} disabled={disabled} value={v} onChange={e => set(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

function Notes({ p, task, canAdd, onClose }) {
  const { t, nm, time } = useI18n();
  const url = itemUrl(p, 'task', task.id) + '/notes';
  const state = useLoad(() => api.get(url), [url]);
  const [text, setText] = useState('');
  return (
    <Dialog title={`${t('notes')}: ${nm(task, 'title')}`} onClose={onClose}>
      {task.description && <p className="pre muted">{task.description}</p>}
      {canAdd && <Form submit={t('add_note')} onSubmit={async () => { await api.post(url, { text }); setText(''); await state.reload(); }}>
        <Area label={t('write_note')} required maxLength={4000} value={text} onChange={setText} /><small className="muted">{t('notes_kept')}</small></Form>}
      <Loaded state={state}>{({ notes }) => (notes.length ? <ul className="notes">{notes.map(n => <li key={n.id}><p className="pre" dir="auto">{n.text}</p><small className="muted">{n.by_name} · {time(n.at)}</small></li>)}</ul> : <p className="muted">{t('no_notes')}</p>)}</Loaded>
      <div className="dialog-actions"><button className="btn" onClick={onClose}>{t('close')}</button></div>
    </Dialog>
  );
}
