import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import '../styles/attachments.css';
import { useArrival } from './Found.jsx';
import { itemUrl } from './ItemForm.jsx';
import { Bar, Confirm, Dialog, Loaded, useLoad, useToast } from './ui.jsx';

const KB = 1024, MB = KB * KB;
const THUMB_MAX = 3 * MB;                               // a larger picture is read only when it is opened
const fail = (code, data) => Object.assign(new Error(code), { code, data });

// ---- sending ----
// The server allows 600 requests a minute per person: the parts use at most 400, so the other pages keep working.
const PER_MINUTE = 400, PARALLEL = 2, TIMEOUT = 60_000, GIVE_UP = 5 * 60_000;
let sent = [];
const wait = (ms, signal) => new Promise((ok, no) => {
  const end = () => { clearTimeout(id); no(fail('cancelled')); }, id = setTimeout(() => { signal.removeEventListener('abort', end); ok(); }, ms);
  if (signal.aborted) end(); else signal.addEventListener('abort', end, { once: true });
});
async function turn(signal, onWait) {
  for (;;) {
    const now = Date.now();
    sent = sent.filter(x => x > now - 60_000);
    if (sent.length < PER_MINUTE) { sent.push(now); return; }
    onWait('paused');
    await wait(sent[0] + 60_050 - now, signal);
  }
}
// The promise, unless it is cancelled or gets no answer in time.
const answer = (promise, signal) => new Promise((ok, no) => {
  const end = () => no(fail('cancelled')), id = setTimeout(() => no(fail('network')), TIMEOUT);
  signal.addEventListener('abort', end, { once: true });
  promise.then(ok, no).finally(() => { clearTimeout(id); signal.removeEventListener('abort', end); });
});
// One request that is safe to repeat: again after a pause when the server asks for one or cannot be reached.
async function send(request, signal, onWait, repeat = true) {
  for (let k = 0, since = null; ;) {
    await turn(signal, onWait);
    try {
      const r = await answer(request(), signal);
      onWait(null);
      return r;
    } catch (e) {
      if (signal.aborted) throw e;
      if (e.status === 429) { onWait('paused'); await wait((e.data.retry_after ?? 10) * 1000, signal); continue; }
      since ??= Date.now();
      if (!repeat || !(e.code === 'network' || [502, 503, 504].includes(e.status)) || Date.now() - since > GIVE_UP) throw e;
      onWait('offline');
      await wait(Math.min(1000 * 2 ** k++, 15_000), signal);
    }
  }
}
const base64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

async function upload(u, { start, fileUrl, changed }) {
  const { signal } = u.stop, onWait = w => { if (u.wait !== w) { u.wait = w; changed(); } };
  const drop = id => api.del(fileUrl(id)).catch(() => {});                                // what stays behind is removed after a day
  try {
    const bytes = new Uint8Array(await u.file.arrayBuffer().catch(() => { throw fail('file_unreadable'); }));
    if (bytes.length !== u.size) throw fail('file_unreadable');
    const sha256 = globalThis.crypto?.subtle && hex(await crypto.subtle.digest('SHA-256', bytes));        // HTTPS only
    // not repeated by itself: a lost answer would leave a second upload behind
    const { id, parts, part } = await send(() => api.post(start, { name: u.name, size: u.size }).then(r => { if (signal.aborted) drop(r.id); return r; }), signal, onWait, false);
    u.id = id;
    let next = 0;
    const worker = async () => {
      while (next < parts) {
        const n = next++, data = bytes.subarray(n * part, (n + 1) * part), body = { data: base64(data) };
        await send(() => api.put(`${fileUrl(id)}/parts/${n}`, body), signal, onWait);
        u.sent += data.length;
        changed();
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    u.state = 'checking'; changed();
    return await send(() => api.post(`${fileUrl(id)}/finish`, sha256 ? { sha256 } : {}), signal, onWait);
  } catch (e) {
    u.stop.abort();                                      // also the other worker
    if (u.id) await drop(u.id);
    throw e;
  }
}

// ---- screen ----
export default function Attachments(props) {
  return <Files key={props.task.id} {...props} />;
}

function Files({ p, task, canAdd }) {
  const { t, time, errText } = useI18n(), { show, attempt } = useToast(), { user } = useSession(), head = useId();
  const url = itemUrl(p, 'task', task.id) + '/attachments', fileUrl = id => `${p.url}/attachments/${id}`;
  const state = useLoad(() => api.get(url), [url]), asked = useArrival('file', !!state.data);
  const [open, setOpen] = useState(null), [ask, setAsk] = useState(null), [over, setOver] = useState(false);
  const input = useRef(null);
  // the queue is changed in place by the sending; `redraw` shows it
  const queue = useRef([]), busy = useRef(false), [, redraw] = useState(0), changed = () => redraw(n => n + 1);
  const ups = queue.current, active = ups.filter(u => u.state !== 'failed');
  const remove = u => { queue.current = queue.current.filter(x => x !== u); changed(); };

  const size = n => (n < KB ? t('file_b', { n }) : n < MB ? t('file_kb', { n: Math.round(n / KB) }) : t('file_mb', { n: Math.round(n / MB * 10) / 10 }));

  const run = async () => {
    if (busy.current) return;
    busy.current = true;
    for (let u; (u = queue.current.find(x => x.state === 'waiting'));) {
      u.state = 'sending'; changed();
      try {
        const f = await upload(u, { start: url, fileUrl, changed });
        show(t('file_added', { name: f.name }));
        await state.reload();
        remove(u);
      } catch (e) {
        if (u.cancelled) remove(u); else { Object.assign(u, { state: 'failed', error: e, wait: null }); changed(); }
      }
    }
    busy.current = false;
  };
  // Refusals that are already certain; the server checks all of it again.
  const refusal = (f, folder) => {
    if (!state.data) return null;
    const { limits: l, used, unfinished } = state.data, now = queue.current.filter(u => u.state !== 'failed');
    const mine = unfinished.filter(x => now.some(u => u.id === x.id)), sum = list => list.reduce((a, x) => a + x.size, 0);
    if (folder) return fail('file_unreadable');
    if (!f.size) return fail('file_empty');
    if (f.size > l.file) return fail('file_too_large', { max: l.file / MB });
    if (f.name.length > l.name) return fail('file_name_long', { max: l.name });
    if (used.files - mine.length + now.length >= l.files) return fail('too_many_files', { max: l.files });
    const taken = used.size - sum(mine) + sum(now);
    if (taken + f.size > l.project) return fail('project_files_full', { max: l.project / MB, left: Math.max(0, Math.floor((l.project - taken) / MB * 10) / 10) });
    return null;
  };
  const entry = (file, name) => ({ key: crypto.getRandomValues(new Uint32Array(2)).join('-'), file, name, size: file.size, sent: 0, state: 'waiting', wait: null, error: null, stop: new AbortController() });
  const add = (files, folders = []) => {
    for (const [i, f] of [...files].entries()) {
      const u = entry(f, f.name), error = refusal(f, folders[i]);
      queue.current = [...queue.current, error ? { ...u, state: 'failed', error, final: true } : u];
    }
    changed();
    run();
  };
  const again = u => { const n = entry(u.file, u.name), error = refusal(u.file); queue.current = queue.current.map(x => (x === u ? (error ? { ...n, state: 'failed', error } : n) : x)); changed(); run(); };
  const cancel = u => { if (u.state === 'waiting') return remove(u); u.cancelled = true; u.stop.abort(); };

  const live = useRef(null);
  live.current = { add, ready: canAdd && !!state.data, left: () => show(t('file_left'), true) };
  useEffect(() => {
    // A picture from the clipboard. Text wins: copied from a document it brings a picture of itself along.
    const paste = e => {
      const c = e.clipboardData, pictures = [...(c?.files ?? [])].filter(f => f.type.startsWith('image/'));
      if (!live.current.ready || !pictures.length || c.types.includes('text/plain')) return;
      e.preventDefault();
      const d = new Date(), stamp = new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');
      live.current.add(pictures.map(f => (/^image\.\w+$/.test(f.name) ? new File([f], f.name.replace('image', 'image-' + stamp), { type: f.type }) : f)));
    };
    const running = () => queue.current.filter(u => u.state !== 'failed');
    const stay = e => { if (running().length) e.preventDefault(); };
    // a file dropped beside the area would replace the page
    const guard = e => { if (e.dataTransfer?.types.includes('Files') && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } };
    const gone = () => { for (const u of running()) if (u.id) fetch('/api' + fileUrl(u.id), { method: 'DELETE', keepalive: true, headers: { 'X-Requested-With': 'pmp' } }).catch(() => {}); };
    const on = [['paste', paste], ['beforeunload', stay], ['dragover', guard], ['drop', guard], ['pagehide', gone]];
    for (const [k, f] of on) window.addEventListener(k, f);
    return () => {
      for (const [k, f] of on) window.removeEventListener(k, f);
      if (running().length) live.current.left();
      for (const u of running()) { u.cancelled = true; u.stop.abort(); }
      queue.current = [];
    };
  }, []);                                                // eslint-disable-line react-hooks/exhaustive-deps

  const drop = e => {
    e.preventDefault(); setOver(false);
    const items = [...e.dataTransfer.items].filter(i => i.kind === 'file');
    add(e.dataTransfer.files, items.map(i => !!i.webkitGetAsEntry?.()?.isDirectory));
  };
  const mayDelete = f => p.editable && !task.archived_at && (p.can('structure.edit') || (f.uploaded_by === user.id && p.can('task.progress')));
  const named = (action, name) => ({ 'aria-label': t('file_named', { action: t(action), name }) });

  return (
    <section className="card files" aria-labelledby={head}>
      <h2 id={head}>{t('files')} {state.data && <bdi className="num muted">{state.data.files.length}</bdi>}</h2>
      {canAdd && state.data && (
        <div className={'file-drop' + (over ? ' over' : '')} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }} onDrop={drop}>
          <div className="row"><button type="button" className="btn" onClick={() => input.current.click()}>{t('file_choose')}</button><span className="muted">{t('file_drop')}</span></div>
          <input ref={input} type="file" multiple hidden aria-label={t('file_choose')} onChange={e => { add(e.target.files); e.target.value = ''; }} />
          <small className="muted">{t('file_limits', { file: size(state.data.limits.file), files: state.data.limits.files, project: size(state.data.limits.project), used: size(state.data.used.size) })}</small>
        </div>
      )}
      {ups.length > 0 && <ul className="file-list">{ups.map(u => (
        <li key={u.key}>
          <Kind name={u.name} />
          <div className="file-text"><span className="file-name"><bdi>{u.name}</bdi></span>
            {u.state === 'failed' ? <p className="bad-text small" role="alert">{t('file_refused')}: {errText(u.error)}</p> : <>
              {u.state !== 'waiting' && <Bar value={u.sent / u.size * 100} label={t('file_progress', { name: u.name })} />}
              <small className="muted">{size(u.size)} · {u.wait ? t('file_' + u.wait) : u.state === 'sending' ? <bdi className="num">{Math.floor(u.sent / u.size * 100)}%</bdi> : t('file_' + u.state)}</small></>}
          </div>
          <span className="row">{u.state === 'failed' ? <>{!u.final && <button type="button" className="btn small" {...named('retry', u.name)} onClick={() => again(u)}>{t('retry')}</button>}
            <button type="button" className="btn small" {...named('file_dismiss', u.name)} onClick={() => remove(u)}>{t('file_dismiss')}</button></>
            : <button type="button" className="btn small" {...named('cancel', u.name)} onClick={() => cancel(u)}>{t('cancel')}</button>}</span>
        </li>))}</ul>}
      <Loaded state={state}>{({ files, unfinished }) => {
        const left = canAdd ? unfinished.filter(f => !active.some(u => u.id === f.id)) : [];
        return files.length || left.length ? <ul className="file-list">
          {left.map(f => <li key={f.id}><Kind name={f.name} />
            <div className="file-text"><span className="file-name"><bdi>{f.name}</bdi></span><small className="muted"><span className="warn-text">{t('file_unfinished')}</span> · {size(f.size)} · {time(f.created_at)}<br />{t('file_unfinished_note')}</small></div>
            <span className="row"><button type="button" className="btn small" {...named('remove', f.name)} onClick={async () => { await attempt(() => api.del(fileUrl(f.id)), t('file_deleted')); await state.reload(); }}>{t('remove')}</button></span></li>)}
          {files.map(f => <li key={f.id} data-file={f.id} className={f.id === asked ? 'arrived' : undefined}>
            {f.image ? <button type="button" className="file-open" aria-label={t('file_open', { name: f.name })} onClick={() => setOpen(f)}>{f.size <= THUMB_MAX ? <Thumb src={`/api${fileUrl(f.id)}?inline=1`} name={f.name} /> : <Kind name={f.name} />}</button> : <Kind name={f.name} />}
            <div className="file-text"><span className="file-name"><bdi>{f.name}</bdi></span><small className="muted">{size(f.size)} · <bdi>{f.by_name}</bdi> · {time(f.ready_at)}</small></div>
            <span className="row"><a className="btn small" href={'/api' + fileUrl(f.id)} download={f.name} {...named('file_download', f.name)}>{t('file_download')}</a>
              {mayDelete(f) && <button type="button" className="btn small" {...named('file_delete', f.name)} onClick={() => setAsk(f)}>{t('file_delete')}</button>}</span></li>)}
        </ul> : !ups.length && <p className="muted">{t('no_files')}</p>;
      }}</Loaded>
      {open && <Dialog title={<bdi>{open.name}</bdi>} onClose={() => setOpen(null)}>
        <Picture src={`/api${fileUrl(open.id)}?inline=1`} name={open.name} />
        <div className="dialog-actions"><a className="btn" href={'/api' + fileUrl(open.id)} download={open.name}>{t('file_download')}</a><button type="button" className="btn" onClick={() => setOpen(null)}>{t('close')}</button></div></Dialog>}
      {ask && <Confirm title={t('file_delete_ask', { name: ask.name })} note={t('file_delete_note')} action={t('file_delete')} onClose={() => setAsk(null)}
        onConfirm={async () => { await attempt(() => api.del(fileUrl(ask.id)), t('file_deleted')); setAsk(null); await state.reload(); }} />}
    </section>
  );
}

const Kind = ({ name }) => <span className="file-kind" aria-hidden="true"><bdi>{/\.([a-z0-9]{1,4})$/i.exec(name)?.[1].toUpperCase() ?? '···'}</bdi></span>;
function Thumb({ src, name }) {
  const [bad, setBad] = useState(false);
  return bad ? <Kind name={name} /> : <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} />;
}
function Picture({ src, name }) {
  const { t } = useI18n();
  const [s, set] = useState('loading');
  return (
    <div className="file-picture">
      {s === 'loading' && <p className="muted" role="status">{t('loading')}</p>}
      {s === 'bad' ? <p role="alert">{t('file_no_preview')}</p> : <img src={src} alt={name} onLoad={() => set('ok')} onError={() => set('bad')} />}
    </div>
  );
}
