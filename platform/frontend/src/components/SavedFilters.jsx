import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import '../styles/filters.css';
import { Check, Confirm, Dialog, Form, Input, Tag, useLoad, useToast } from './ui.jsx';

// Name in the address → field of GET /tasks, under which it is saved (services/filters.js). The board has no use for the last two.
const LIST = { q: 'q', component: 'component_id', assignee: 'assignee', priority: 'priority', type: 'type', label: 'label', test: 'test_status', review: 'review_status', schedule: 'schedule', archived: 'archived', sort: 'sort' };
const { archived, sort, ...BOARD } = LIST;

// The saved filters of a page ('list' or 'board') and the one in use, all from the address: the fields as always, and
// `saved`, which says where they came from: an id, the key of a ready-made one, or "all" for somebody who left their default.
// waiting: the page is about to open with a default, so there is nothing to show yet.
export function useSavedFilters(p, page) {
  const { t } = useI18n(), [params, setParams] = useSearchParams(), names = page === 'list' ? LIST : BOARD, keys = Object.keys(names);
  const state = useLoad(() => api.get(p.url + '/filters'), [p.url]), d = state.data;
  const get = k => params.get(k)?.trim() ?? '', used = keys.filter(get), saved = get('saved');
  const all = d ? [...d.builtin.map(b => ({ ...b, id: b.key, builtin: true, board: true, name: t('sf_' + b.key), gone: {}, names: {} })), ...d.filters] : [];
  const fits = f => page === 'list' || f.board, find = id => all.find(f => String(f.id) === String(id) && fits(f));
  const active = find(saved) ?? null, start = d?.defaults[page] ? find(d.defaults[page]) : undefined, bare = !saved && !used.length;
  const values = f => Object.fromEntries(keys.filter(k => names[k] in f).map(k => [k, String(f[names[k]])]));
  const fill = f => q => { const n = new URLSearchParams(q); [...keys, 'offset'].forEach(k => n.delete(k)); Object.entries(values(f.fields)).forEach(([k, v]) => n.set(k, v)); n.set('saved', f.id); return n; };
  // every change of the address by the page: with a default, an empty one has to say that it is meant
  const write = (change, options) => setParams(q => { const n = new URLSearchParams(q); change(n); if (start && !n.get('saved') && !keys.some(k => n.get(k))) n.set('saved', 'all'); return n; }, options);
  // an older address of a filter may still have the part that is gone
  const stale = active ? Object.entries(values(active.gone)).filter(([k, v]) => get(k) === v).map(([k]) => k) : [];
  const opening = bare && !!start;
  useEffect(() => { if (opening) setParams(fill(start), { replace: true }); }, [opening]);                                  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (stale.length) write(n => stale.forEach(k => n.delete(k)), { replace: true }); }, [stale.join()]);   // eslint-disable-line react-hooks/exhaustive-deps
  const want = active ? values(active.fields) : {};
  return {
    p, page, state, all, active, start, fits, get, write, any: used.length > 0, waiting: bare && (d ? opening : !state.error),
    changed: !!active && keys.some(k => get(k) !== (want[k] ?? '')),
    dropped: active ? Object.keys(values(active.gone)).filter(k => !get(k)) : [],
    fields: Object.fromEntries(used.map(k => [names[k], get(k)])),
    apply: f => setParams(fill(f)),
    leave: () => write(n => [...keys, 'offset', 'saved'].forEach(k => n.delete(k))),
    clear: () => write(n => [...keys.filter(k => k !== 'sort'), 'offset', 'saved'].forEach(k => n.delete(k))),
    // a value of the filter in use that the list of a choice does not have (nobody's task carries the label at the moment)
    choices: (k, options) => { const v = get(k), known = !v || options.some(([x]) => String(x) === v); return known ? options : [...options, [v, (String(active?.fields[names[k]]) === v && active.names[k]) || t('sf_other')]]; },
  };
}

export default function SavedFilters({ of }) {
  const { p, state, all, active, start, changed, any, fields } = of, { t, field } = useI18n(), { attempt } = useToast();
  const [open, setOpen] = useState(false), [form, setForm] = useState(null), [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), box = useRef(null);
  const edit = p.can('structure.edit'), own = active && !active.builtin, may = p.editable && own && active.may_change, opens = (start?.id ?? null) === (active?.id ?? null);
  useEffect(() => {
    if (!open) return;
    box.current.querySelector('.sf-item[aria-current]')?.scrollIntoView({ block: 'nearest' });
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false); }, key = e => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button').focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  const choose = f => { setOpen(false); box.current.querySelector('button').focus(); f ? of.apply(f) : of.leave(); };
  const act = async fn => { setBusy(true); const r = await attempt(fn); await state.reload(); setBusy(false); return r; };
  const patch = body => act(() => api.patch(`${p.url}/filters/${active.id}`, body));
  const remove = async () => { if (await act(() => api.del(`${p.url}/filters/${active.id}`))) of.write(n => n.delete('saved'), { replace: true }); setAsk(false); };
  const groups = [['sf_ready', all.filter(f => f.builtin)], ['sf_mine', all.filter(f => !f.builtin && !f.shared)], ['sf_shared', all.filter(f => f.shared)]];
  const choice = f => {
    const on = (active?.id ?? null) === (f?.id ?? null) && (f || !any), fits = !f || of.fits(f);
    return <li key={f?.id ?? 'all'}><button type="button" className="sf-item" aria-current={on || undefined} disabled={!fits} onClick={() => choose(f)}><bdi>{f ? f.name : t('sf_all')}</bdi>
      {start && start.id === f?.id && <Tag>{t('sf_default')}</Tag>}{f?.shared && !f.mine && <bdi className="muted small">{f.owner_name}</bdi>}{!fits && <span className="muted small">{t('sf_list_only')}</span>}</button></li>;
  };
  const name = active ? active.name : t(any ? 'sf_unsaved' : 'sf_all');
  return (
    <>
      <div className="sf" ref={box} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
        <button type="button" className={'btn sf-open' + (active ? ' on' : '')} aria-expanded={open} aria-label={`${t('sf_title')}: ${name}${changed ? ` (${t('sf_changed')})` : ''}`} onClick={() => setOpen(!open)}>
          <bdi>{name}</bdi>{changed && <span className="sf-note">{t('sf_changed')}</span>}</button>
        {active && <button type="button" className="link" onClick={of.leave}>{t('sf_all')}</button>}
        {open && <div className="sf-menu">
          {state.error && !state.data && <p className="sf-empty" role="alert">{t('sf_failed')} <button type="button" className="link" onClick={state.reload}>{t('retry')}</button></p>}
          <div className="sf-lists"><ul>{choice(null)}</ul>
            {groups.map(([title, list]) => list.length > 0 && <div key={title}><p className="sf-head" id={title}>{t(title)}</p><ul aria-labelledby={title}>{list.map(f => choice(f))}</ul></div>)}</div>
          {p.editable && state.data && <div className="sf-acts">
            {may && any && (changed || of.dropped.length > 0) && <button type="button" className="btn small primary" disabled={busy} onClick={() => patch({ fields })}>{t('save')}</button>}
            {any && <button type="button" className="btn small" onClick={() => { setOpen(false); setForm({ name: '', shared: false }); }}>{t('sf_save_new')}</button>}
            {may && <button type="button" className="btn small" onClick={() => { setOpen(false); setForm({ id: active.id, name: active.name }); }}>{t('sf_rename')}</button>}
            {may && (active.shared || edit) && <button type="button" className="btn small" disabled={busy} onClick={() => patch({ shared: !active.shared })}>{t(active.shared ? 'sf_unshare' : 'sf_share')}</button>}
            {may && <button type="button" className="btn small" onClick={() => { setOpen(false); setAsk(true); }}>{t('delete')}</button>}
            {(active || (start && !any)) && <Check label={t('sf_open_with', { name })} value={opens} disabled={busy || (opens && !active)} onChange={on => act(() => api.put(p.url + '/filters/default', { page: of.page, use: on && active ? active.id : null }))} />}
          </div>}
        </div>}
      </div>
      {of.dropped.length > 0 && <p className="notice sf-gone" role="status">{t('sf_gone', { what: of.dropped.map(k => (k === 'component' ? p.level('component') : field(k))).join(t('sf_and')) })}</p>}
      {form && <Dialog title={t(form.id ? 'sf_rename_title' : 'sf_new')} onClose={() => setForm(null)}>
        <Form onCancel={() => setForm(null)} onSubmit={async () => {
          const r = await (form.id ? api.patch(`${p.url}/filters/${form.id}`, { name: form.name }) : api.post(p.url + '/filters', { name: form.name, fields, shared: form.shared }));
          await state.reload(); setForm(null);
          if (!form.id) of.write(n => n.set('saved', r.id), { replace: true });
        }}>
          <Input label={t('sf_name')} dir="auto" required autoFocus maxLength={60} value={form.name} onChange={v => setForm({ ...form, name: v })} />
          {!form.id && edit && <Check label={t('sf_share_new')} value={form.shared} onChange={v => setForm({ ...form, shared: v })} />}
          {!form.id && fields.assignee === 'me' && <p className="muted small">{t('sf_me_hint')}</p>}
        </Form></Dialog>}
      {ask && active && <Confirm title={t('sf_delete_ask', { name: active.name })} note={t(active.shared ? 'sf_delete_shared' : 'sf_delete_note')} action={t('delete')} onClose={() => setAsk(false)} onConfirm={remove} />}
    </>
  );
}
