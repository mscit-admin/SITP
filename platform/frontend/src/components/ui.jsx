import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';

// ---- loading ----
// load(): any promise. The latest call wins; a reload keeps the old data on screen.
export function useLoad(load, deps) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const run = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const n = ++run.current;
    set(s => ({ ...s, loading: true }));
    try { const data = await load(); if (n === run.current) set({ data, error: null, loading: false }); }
    catch (error) { if (n === run.current) set({ data: null, error, loading: false }); }
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}
export function Loaded({ state, children }) {
  const { t, errText } = useI18n();
  if (state.data) return children(state.data);
  if (state.error) return <div className="empty" role="alert"><p>{errText(state.error)}</p><button className="btn" onClick={state.reload}>{t('retry')}</button></div>;
  return <p className="empty muted">{t('loading')}</p>;
}

// ---- messages ----
const ToastCtx = createContext(null);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const { t, errText } = useI18n();
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (!msg) return; const id = setTimeout(() => setMsg(null), msg.action ? 10_000 : msg.bad ? 7000 : 2500); return () => clearTimeout(id); }, [msg]);
  // action: { label, run }: a button in the message
  const show = useCallback((text, bad = false, action = null) => setMsg({ text, bad, action }), []);
  // attempt(fn): runs a change, shows its error; → its result (true when it has none), or null after an error
  const attempt = async (fn, done = t('saved')) => {
    try { const r = await fn(); if (done) show(done); return r ?? true; } catch (e) { show(errText(e), true); return null; }
  };
  return (
    <ToastCtx.Provider value={{ show, attempt }}>
      {children}
      <div className="toast-area" role="status">{msg && <div className={'toast' + (msg.bad ? ' bad' : '')}>{msg.text}{msg.action && <button type="button" onClick={() => { setMsg(null); msg.action.run(); }}>{msg.action.label}</button>}</div>}</div>
    </ToastCtx.Provider>
  );
}

// ---- dialogs (native: focus trap, Esc and backdrop come with the browser) ----
export function Dialog({ title, onClose, children }) {
  const ref = useRef(null), id = useId();
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={e => { if (e.target === ref.current) onClose(); }} onCancel={e => { if (e.target === ref.current) onClose(); }}>
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}
export function Confirm({ title, note, action, onClose, onConfirm }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose}>
      {note && <p>{note}</p>}
      <div className="dialog-actions">
        <button className="btn" onClick={onClose}>{t('cancel')}</button>
        <button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); await onConfirm(); setBusy(false); }}>{action}</button>
      </div>
    </Dialog>
  );
}

// ---- forms ----
export function Field({ label, hint, children }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label>{children(id)}{hint && <small className="muted">{hint}</small>}</div>;
}
export const Input = ({ label, hint, value, onChange, ...p }) => (
  <Field label={label} hint={hint}>{id => <input id={id} value={value ?? ''} onChange={e => onChange(e.target.value)} {...p} />}</Field>
);
export const Area = ({ label, value, onChange, ...p }) => (
  <Field label={label}>{id => <textarea id={id} rows={3} value={value ?? ''} onChange={e => onChange(e.target.value)} {...p} />}</Field>
);
export const Select = ({ label, hint, value, onChange, options, ...p }) => (
  <Field label={label} hint={hint}>{id => <select id={id} value={value ?? ''} onChange={e => onChange(e.target.value)} {...p}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
);
export const Check = ({ label, value, onChange, ...p }) => (
  <label className="check"><input type="checkbox" checked={!!value} onChange={e => onChange(e.target.checked)} {...p} />{label}</label>
);
// Form with its own error line; onSubmit throws to show an error.
export function Form({ onSubmit, submit, onCancel, children }) {
  const { t, errText } = useI18n();
  const [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const go = async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try { await onSubmit(); } catch (x) { setError(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={go}>
      {children}
      {error && <p className="form-error" role="alert">{errText(error)}</p>}
      <div className="dialog-actions">
        {onCancel && <button type="button" className="btn" onClick={onCancel}>{t('cancel')}</button>}
        <button className="btn primary" disabled={busy}>{submit ?? t('save')}</button>
      </div>
    </form>
  );
}

// Select used as a filter: the empty choice means "all"
export const Filter = ({ label, value, onChange, options }) => {
  const { t } = useI18n();
  return <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}><option value="">{label}: {t('all')}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
};

// ---- display ----
export const Pct = ({ value }) => <bdi className="num">{value === null || value === undefined ? '—' : `${Math.round(value * 10) / 10}%`}</bdi>;
export const Bar = ({ value, label }) => (
  <div className="bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value ?? 0)}><i style={{ inlineSize: `${value ?? 0}%` }} /></div>
);
export const Tag = ({ kind = '', children }) => <span className={'tag ' + kind}>{children}</span>;
export const ProjectStatus = ({ status }) => { const { t } = useI18n(); return <Tag kind={'st-' + status}>{t('status_' + status)}</Tag>; };
// State of a task or milestone against its date: { state, late, remaining }
const S_KIND = { overdue: 'bad', at_risk: 'warn', due_soon: 'warn', on_track: 'good', done: 'good' };
export function Schedule({ s, milestone = false }) {
  const { t } = useI18n();
  return <><Tag kind={S_KIND[s.state]}>{t((milestone && ['done', 'overdue'].includes(s.state) ? 'm_' : 's_') + s.state)}</Tag>
    {s.late > 0 && s.state !== 'done' ? <div className="muted small">{t(milestone ? 'm_days_late' : 'days_late', { n: s.late })}</div> : s.remaining !== null && s.state !== 'done' && <div className="muted small">{t('days_left', { n: s.remaining })}</div>}</>;
}
export const Waiting = ({ n }) => { const { t } = useI18n(); return n > 0 && <span title={t('waiting_hint')}><Tag kind="warn">{t('waiting_n', { n })}</Tag></span>; };
export function Copyable({ text }) {
  const { t } = useI18n(), { show } = useToast();
  return <div className="copyable"><code dir="ltr">{text}</code><button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(text).then(() => show(t('copied')))}>{t('copy')}</button></div>;
}
