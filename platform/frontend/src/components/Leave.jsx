import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { Area, Confirm, Dialog, Form, Input, Select, Tag, useToast } from './ui.jsx';

const TYPES = ['annual', 'sick', 'emergency', 'unpaid', 'mission', 'other'];        // services/leave.js
const KIND = { asked: 'warn', approved: 'good', rejected: 'bad', cancelled: 'bad' };
export const Days = ({ from, to }) => { const { day } = useI18n(); return <span className="nowrap"><bdi>{day(from)}</bdi>{to !== from && <> – <bdi>{day(to)}</bdi></>}</span>; };

// Requests for leave. own: of the reader, who takes them back; otherwise the reader decides. names: whose each one is.
export function LeaveList({ items, own = false, names = false, onDone }) {
  const { t, time } = useI18n(), { attempt } = useToast(), [ask, setAsk] = useState(null), [busy, setBusy] = useState(false);
  const url = l => '/attendance/leave/' + l.id;
  const run = async (fn, done) => { setBusy(true); await attempt(fn, t(done)); setAsk(null); setBusy(false); onDone(); };
  if (!items.length) return <p className="muted">{t('lv_none')}</p>;
  return (
    <>
      <ul className="at-leave">{items.map(l => (
        <li key={l.id}>
          <div className="at-leave-text">
            <div>{names && <strong>{l.full_name} · </strong>}<strong>{t('leave_type_' + l.type)}</strong> <Tag kind={KIND[l.status]}>{t('lv_s_' + l.status)}</Tag></div>
            <div><Days from={l.first_day} to={l.last_day} /> · {t('lv_days', { n: l.days })}</div>
            {l.over > 0 && <div><Tag kind="warn">{t('lv_over', { n: l.over })}</Tag></div>}
            {l.reason && <p className="pre" dir="auto">{t('lv_why', { reason: l.reason })}</p>}
            {l.decision_note ? <p className="pre" dir="auto">{t('lv_answer', { who: l.decided_by, reason: l.decision_note })}</p> : l.decided_at && l.status !== 'withdrawn' && <p className="muted small">{t('lv_decided', { who: l.decided_by, at: time(l.decided_at) })}</p>}
          </div>
          <div className="row">
            {own && l.status === 'draft' && <button className="btn small" disabled={busy} onClick={() => setAsk({ l, to: 'edit' })}>{t('edit')}</button>}
            {own && (['draft', 'asked'].includes(l.status) || (l.status === 'approved' && !l.started)) && <button className="btn small" disabled={busy} onClick={() => setAsk({ l, to: 'withdraw' })}>{t('lv_withdraw')}</button>}
            {!own && l.status === 'asked' && <><button className="btn small primary" disabled={busy} onClick={() => run(() => api.post(url(l) + '/approve'), 'lv_approved')}>{t('lv_approve')}</button><button className="btn small" disabled={busy} onClick={() => setAsk({ l, to: 'reject' })}>{t('lv_reject')}</button></>}
            {!own && l.status === 'approved' && <button className="btn small" disabled={busy} onClick={() => setAsk({ l, to: 'cancel' })}>{t('lv_cancel')}</button>}
          </div>
        </li>))}</ul>
      {ask?.to === 'withdraw' && <Confirm title={t('lv_withdraw_ask')} note={<>{t('leave_type_' + ask.l.type)}: <Days from={ask.l.first_day} to={ask.l.last_day} /></>} action={t('lv_withdraw')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.post(url(ask.l) + '/withdraw'), 'lv_withdrawn')} />}
      {ask?.to === 'edit' && <LeaveForm draft={ask.l} onClose={() => setAsk(null)} onSaved={() => { setAsk(null); onDone(); }} />}
      {['reject', 'cancel'].includes(ask?.to) && <Why title={t(`lv_${ask.to}_of`, { name: ask.l.full_name })} action={t('lv_' + ask.to)} onClose={() => { setAsk(null); onDone(); }} onSend={async reason => { await api.post(`${url(ask.l)}/${ask.to}`, { reason }); }} done={t(ask.to === 'reject' ? 'lv_rejected' : 'lv_cancelled')} />}
    </>
  );
}
function Why({ title, action, done, onSend, onClose }) {
  const { t } = useI18n(), { show } = useToast(), [reason, setReason] = useState('');
  return <Dialog title={title} onClose={onClose}><Form submit={action} onCancel={onClose} onSubmit={async () => { await onSend(reason); show(done); onClose(); }}><Area label={t('lv_reason_shown')} required maxLength={1000} dir="auto" value={reason} onChange={setReason} /></Form></Dialog>;
}

export function LeaveForm({ draft, onClose, onSaved }) {
  const { t, errText } = useI18n(), { show } = useToast();
  const [f, set] = useState({ type: draft?.type ?? 'annual', first_day: draft?.first_day ?? '', last_day: draft?.last_day ?? '', reason: draft?.reason ?? '' }), [info, setInfo] = useState(null), on = k => v => set(x => ({ ...x, [k]: v }));
  const to = f.last_day || f.first_day;
  useEffect(() => {
    setInfo(null);
    if (!f.first_day) return;
    let live = true;
    const id = setTimeout(() => api.get('/attendance/leave/preview' + qs({ first_day: f.first_day, last_day: to })).then(r => live && setInfo(r), error => live && setInfo({ error })), 250);
    return () => { live = false; clearTimeout(id); };
  }, [f.first_day, to]);
  const save = async send => {
    const body = { ...f, last_day: to, send };
    await (draft ? api.patch('/attendance/leave/' + draft.id, body) : api.post('/attendance/leave', body));
    show(t(send ? 'lv_sent' : 'lv_saved_draft')); onSaved();
  };
  const [error, setError] = useState(null);
  return (
    <Dialog title={t(draft ? 'lv_edit' : 'lv_new')} onClose={onClose}>
      <Form submit={t('lv_send')} onCancel={onClose} onSubmit={async () => { setError(null); await save(true); }}>
        <Select label={t('leave_type')} value={f.type} onChange={on('type')} options={TYPES.map(k => [k, t('leave_type_' + k)])} />
        <div className="two-col tight"><Input label={t('lv_first')} type="date" required value={f.first_day} onChange={on('first_day')} /><Input label={t('lv_last')} type="date" min={f.first_day} value={f.last_day} onChange={on('last_day')} /></div>
        <div role="status">{info && (info.error ? <p className="form-error">{errText(info.error)}</p> : <><p><strong>{t('lv_days', { n: info.days })}</strong>{f.type === 'annual' && info.years.map(y => <span key={y.year} className="muted"> · {t('lv_remaining', { year: y.year, n: y.remaining })}</span>)}</p>
          {f.type === 'annual' && info.years.filter(y => y.days > Math.max(0, y.remaining)).map(y => <p key={y.year} className="notice">{t('lv_over_me', { year: y.year, n: y.days - Math.max(0, y.remaining) })}</p>)}</>)}</div>
        <Area label={t('lv_reason')} maxLength={1000} dir="auto" value={f.reason} onChange={on('reason')} />{f.type === 'sick' && <p className="muted small">{t('lv_sick_d')}</p>}
        {error && <p className="form-error" role="alert">{errText(error)}</p>}
        <button type="button" className="link" disabled={!f.first_day} onClick={() => { setError(null); save(false).catch(setError); }}>{t('lv_draft')}</button>
      </Form>
    </Dialog>
  );
}
