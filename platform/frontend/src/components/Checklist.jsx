import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { itemUrl } from './ItemForm.jsx';
import { Bar, Confirm, Loaded, useLoad, useToast } from './ui.jsx';

const MAX = 100, LENGTH = 300;         // the server's limits

// The checklist of a task. onPercent(n): takes over the share of ticked items as the progress; without it, or where allowed(n) says no, nothing is offered.
export default function Checklist({ p, task, canEdit, onPercent, allowed }) {
  const { t, time, errText } = useI18n(), { show } = useToast();
  const url = itemUrl(p, 'task', task.id) + '/checklist';
  const state = useLoad(() => api.get(url), [url]);
  const [ticks, setTicks] = useState({}), [editing, setEditing] = useState(false), [rename, setRename] = useState(null), [ask, setAsk] = useState(null);
  const box = useRef(null), focus = useRef(null);
  // a moved row leaves the page for a moment and a removed one for good: the focus is put where the work goes on
  useEffect(() => {
    if (!focus.current || !box.current) return;
    for (const s of focus.current) { const el = box.current.querySelector(s); if (el && !el.disabled) { el.focus(); break; } }
    focus.current = null;
  });

  const change = async (fn, then) => {
    let done = false;
    try { await fn(); done = true; } catch (e) { show(errText(e), true); }
    await state.reload();                // also after a refusal, and it brings the changes of others
    if (done) then?.();
    return done;
  };
  const tick = async (x, done) => {
    setTicks(s => ({ ...s, [x.id]: done }));
    await change(() => api.patch(`${url}/${x.id}`, { done }));
    setTicks(({ [x.id]: _, ...s }) => s);
  };
  const move = (x, dir, place, n) => change(() => api.patch(`${url}/${x.id}`, { move: dir }), () => {
    focus.current = [`[data-id="${x.id}"] [data-act=${dir}]`, `[data-id="${x.id}"] [data-act=${dir === 'up' ? 'down' : 'up'}]`];
    show(t('chk_moved', { place, n }));
  });
  const stopRename = x => { focus.current = [`[data-id="${x.id}"] [data-act=rename]`]; setRename(null); };
  const saveRename = async x => {
    const text = rename.text.trim();
    if (text && (text === x.text || await change(() => api.patch(`${url}/${x.id}`, { text })))) stopRename(x);
  };
  const remove = async (x, next) => {
    await change(() => api.del(`${url}/${x.id}`), () => { focus.current = [next ? `[data-id="${next.id}"] [data-act=remove]` : '.chk-add input', '.chk-add input']; });
    setAsk(null);
  };

  return (
    <section className="card" aria-labelledby="chk-title" ref={box}>
      <div className="td-head"><h2 id="chk-title">{t('chk_title')}</h2>
        {canEdit && state.data?.items.length > 0 && <button className="btn small" aria-pressed={editing} onClick={() => { setEditing(!editing); setRename(null); }}>{t(editing ? 'chk_edit_end' : 'chk_edit')}</button>}</div>
      <Loaded state={state}>{({ items }) => {
        const isDone = x => ticks[x.id] ?? !!x.done_at, done = items.filter(isDone).length, share = Math.round(done / items.length * 100);
        return (
          <>
            {items.length > 0 ? <>
              <div className="chk-sum"><span className="num" aria-live="polite">{t('chk_done', { n: done, m: items.length })}</span><Bar value={share} label={t('chk_title')} />
                {onPercent && share !== task.percent && allowed(share) && <button className="btn small" onClick={() => onPercent(share)}>{t('chk_to_percent', { n: share })}</button>}</div>
              <ul className="chk">{items.map((x, i) => (
                <li key={x.id} data-id={x.id}>
                  {rename?.id === x.id ? (
                    <form className="chk-rename" onSubmit={e => { e.preventDefault(); saveRename(x); }}>
                      <input aria-label={t('chk_rename', { name: x.text })} autoFocus required maxLength={LENGTH} dir="auto" value={rename.text} onChange={e => setRename({ ...rename, text: e.target.value })} onKeyDown={e => { if (e.key === 'Escape') stopRename(x); }} />
                      <button className="btn small primary">{t('save')}</button><button type="button" className="btn small" onClick={() => stopRename(x)}>{t('cancel')}</button>
                    </form>
                  ) : <>
                    <label className={isDone(x) ? 'done' : ''}><input type="checkbox" disabled={!canEdit} checked={isDone(x)} onChange={e => tick(x, e.target.checked)} /><span dir="auto">{x.text}</span></label>
                    {editing && canEdit && <span className="chk-acts">
                      <button className="btn small" data-act="up" disabled={!i} aria-label={t('chk_up', { name: x.text })} onClick={() => move(x, 'up', i, items.length)}>↑</button>
                      <button className="btn small" data-act="down" disabled={i === items.length - 1} aria-label={t('chk_down', { name: x.text })} onClick={() => move(x, 'down', i + 2, items.length)}>↓</button>
                      <button className="btn small" data-act="rename" aria-label={t('chk_rename', { name: x.text })} onClick={() => setRename({ id: x.id, text: x.text })}>{t('edit')}</button>
                      <button className="btn small" data-act="remove" aria-label={t('chk_remove', { name: x.text })} onClick={() => setAsk({ item: x, next: items[i + 1] ?? items[i - 1] })}>{t('remove')}</button></span>}
                    {x.done_at && isDone(x) && <small className="muted">{x.done_by_name && <><bdi>{x.done_by_name}</bdi> · </>}{time(x.done_at)}</small>}
                  </>}
                </li>
              ))}</ul>
            </> : <p className="muted">{t('chk_empty')}</p>}
            {canEdit && (items.length < MAX ? <AddItem url={url} onAdded={state.reload} /> : <p className="muted">{t('chk_max', { max: MAX })}</p>)}
          </>
        );
      }}</Loaded>
      {ask && <Confirm title={t('chk_remove_ask', { name: ask.item.text })} action={t('remove')} onClose={() => setAsk(null)} onConfirm={() => remove(ask.item, ask.next)} />}
    </section>
  );
}

// Enter adds and stays in the field. Items typed quickly are sent one after the other, so they keep their order.
function AddItem({ url, onAdded }) {
  const { t, errText } = useI18n(), { show } = useToast();
  const [text, setText] = useState(''), queue = useRef(Promise.resolve()), input = useRef(null);
  const add = e => {
    e.preventDefault();
    const item = text.trim();
    input.current.focus();
    if (!item) return;
    setText('');
    queue.current = queue.current.then(async () => {
      try { await api.post(url, { text: item }); } catch (x) { show(`${item}: ${errText(x)}`, true); setText(now => now || item); }
      await onAdded();
    });
  };
  return <form className="chk-add" onSubmit={add}><input ref={input} aria-label={t('chk_new')} placeholder={t('chk_new')} maxLength={LENGTH} dir="auto" enterKeyHint="enter" value={text} onChange={e => setText(e.target.value)} /><button className="btn">{t('add')}</button></form>;
}
