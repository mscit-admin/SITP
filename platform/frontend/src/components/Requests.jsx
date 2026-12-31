import { Fragment, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useLive } from '../lib/live.jsx';
import { useSession } from '../lib/session.jsx';
import '../styles/approvals.css';
import { Area, Confirm, Dialog, Form, Tag, useToast } from './ui.jsx';

// Changes of tasks that wait for approval (services/requests.js on the server). There the answer to an edit has `pending`.
export const savedText = (t, r) => t(r?.pending ? 'ap_sent' : 'saved');
export const waits = p => p.project.approval_required && !p.can('task.approve');
export const WaitNote = ({ p }) => { const { t } = useI18n(); return waits(p) && p.editable && p.can('task.progress') && <p className="muted small">{t('ap_note')}</p>; };

const LONG = ['description'], DATES = ['planned_start', 'planned_due', 'actual_start', 'actual_done'];
// The requested changes in words: before → after, and the value now where someone else changed it since.
// brief: a long text is only named
export function Changes({ p, items, brief = false }) {
  const { t, nm, day, lang } = useI18n();
  const label = f => ({ component_id: p.level('component'), assignee_id: t('assignee'), board_column: t('field_board_column'), percent: t('progress') }[f] ?? t(f));
  const one = v => (v.gone ? t('ap_gone') : v.name ?? (nm(v) || nm(v, 'title')));
  const text = (f, v) => {
    if (v === null || v === '' || v === undefined || (Array.isArray(v) && !v.length)) return f === 'assignee_id' ? t('unassigned') : t('ap_empty');
    if (Array.isArray(v)) return v.map((x, i) => <Fragment key={i}>{i > 0 && (lang === 'ar' ? '، ' : ', ')}<bdi>{one(x)}</bdi></Fragment>);
    if (typeof v === 'object') return one(v);
    if (DATES.includes(f)) return day(v);
    if (f === 'percent') return v + '%';
    const prefix = { test_status: 'test_', review_status: 'review_', priority: 'priority_', type: 'type_' }[f];
    return prefix ? t(prefix + v) : String(v);
  };
  return <ul className="ap-changes">{items.map(({ field: f, before, after, now }) => {
    if (brief && LONG.includes(f)) return <li key={f}><span className="muted">{label(f)}:</span> <ins>{t('ap_new_text')}</ins></li>;
    const Was = LONG.includes(f) ? 'span' : 's', long = LONG.includes(f) ? 'ap-long' : undefined;
    return <li key={f}><span className="muted">{label(f)}:</span> <Was className={long}><bdi>{text(f, before)}</bdi></Was>{lang === 'ar' ? ' ← ' : ' → '}<ins className={long}><bdi>{text(f, after)}</bdi></ins>
      {now !== undefined && <span className="ap-now"> · {t('ap_now')}: <bdi className={long}>{text(f, now)}</bdi></span>}</li>;
  })}</ul>;
}

// On the list and on the cards of the board
export function PendingMark({ p, items }) {
  const { t } = useI18n(), { user } = useSession();
  return items?.length > 0 && <div className="ap-mark"><Tag kind="warn">{t('ap_waiting')}</Tag>{items.map(q => <div key={q.id}>{q.requester_id !== user.id && <bdi className="muted">{q.requester}</bdi>}<Changes p={p} items={q.changes} brief /></div>)}</div>;
}

// The reason inside a refusal is an error of its own.
export const useRequestError = () => {
  const { t, errText } = useI18n();
  return e => (e.code === 'request_refused' ? t('err_request_refused', { reason: errText({ code: e.data.reason, data: { ...e.data, reason: undefined } }) }) : errText(e));
};

// The decisions, with their questions. q: a request with its task. done(): after each, also after a refusal, to show what is there now.
export function useDecisions(p, done) {
  const { t, nm } = useI18n(), { show } = useToast(), errText = useRequestError();
  const [ask, setAsk] = useState(null), url = q => `${p.url}/approvals/${q.id}`;
  const run = async (fn, said) => {
    try { await fn(); show(t(said)); } catch (e) { show(errText(e), true); }
    setAsk(null);
    await done();
  };
  const approve = async (q, seen) => {
    try { await api.post(url(q) + '/approve', { revision: q.revision, ...(seen ? { seen } : {}) }); show(t('ap_done')); setAsk(null); } catch (e) {
      if (e.code === 'request_outdated') return setAsk({ kind: 'changed', q, seen: e.data.seen, changes: e.data.changes });       // shown, or shown again with the newest values
      show(errText(e), true); setAsk(null);
    }
    await done();
  };
  const dialogs = ask && (
    ask.kind === 'withdraw' ? <Confirm title={t('ap_withdraw_ask', { name: nm(ask.q.task, 'title') })} note={t('ap_withdraw_note')} action={t('ap_withdraw')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.del(url(ask.q)), 'ap_withdrawn')} />
      : ask.kind === 'reject' ? <Reject key="reject" q={ask.q} onClose={() => setAsk(null)} onSubmit={reason => run(() => api.post(url(ask.q) + '/reject', { revision: ask.q.revision, reason }), 'ap_rejected_ok')} />
        : <Dialog key="changed" title={t('ap_changed_title')} onClose={() => { setAsk(null); done(); }}><p>{t('ap_changed_text')}</p><Changes p={p} items={ask.changes} />
          <div className="dialog-actions"><button className="btn" onClick={() => { setAsk(null); done(); }}>{t('cancel')}</button><button className="btn" onClick={() => setAsk({ kind: 'reject', q: ask.q })}>{t('ap_reject')}</button>
            <button className="btn primary" onClick={() => approve(ask.q, ask.seen)}>{t('ap_approve_still')}</button></div></Dialog>);
  return { approve: q => approve(q), reject: q => setAsk({ kind: 'reject', q }), withdraw: q => setAsk({ kind: 'withdraw', q }), dialogs };
}
function Reject({ q, onClose, onSubmit }) {
  const { t } = useI18n(), [reason, set] = useState('');
  return <Dialog title={t('ap_reject_title', { who: q.requester })} onClose={onClose}><Form submit={t('ap_reject')} onCancel={onClose} onSubmit={() => onSubmit(reason)}>
    <Area label={t('ap_reason')} maxLength={1000} value={reason} onChange={set} /><p className="muted small">{t('ap_reason_hint')}</p></Form></Dialog>;
}

export function RequestText({ p, q }) {
  const { t, time } = useI18n(), { user } = useSession();
  const why = q.status !== 'open' ? null : q.requester_id === user.id && p.can('task.approve') ? 'ap_own' : q.lost ? 'ap_lost' : q.task.archived ? 'ap_archived' : null;
  return (
    <>
      <Changes p={p} items={q.changes} />
      <div className="muted small">{t('ap_asked', { who: q.requester, at: time(q.created_at) })}{q.revision > 1 && <> · {t('ap_updated', { at: time(q.updated_at) })}</>}{q.decided_at && <> · {t('ap_s_' + q.status, { who: q.decided_by, at: time(q.decided_at) })}</>}</div>
      {q.reason && <p className="pre" dir="auto">{t('ap_why', { reason: q.reason })}</p>}
      {why && <p className="small ap-now">{t(why)}</p>}
    </>
  );
}
export function RequestActions({ p, q, act, busy }) {
  const { t } = useI18n(), { user } = useSession(), [on, setOn] = useState(false);
  if (!p.editable) return null;
  if (q.requester_id === user.id) return <button className="btn small" onClick={() => act.withdraw(q)}>{t('ap_withdraw')}</button>;
  return p.can('task.approve') && <span className="row"><button className="btn small primary" disabled={busy || on || q.lost || q.task.archived} onClick={async () => { setOn(true); await act.approve(q); setOn(false); }}>{t('ap_approve')}</button><button className="btn small" disabled={busy || on} onClick={() => act.reject(q)}>{t('ap_reject')}</button></span>;
}

// On the page of a task
export function PendingCard({ p, task, onDone }) {
  const { t } = useI18n(), act = useDecisions(p, onDone);
  const items = (task.pending ?? []).map(q => ({ ...q, task: { ...task, archived: !!task.archived_at } }));
  return <>{items.length > 0 && <section className="card ap-card" aria-label={t('ap_waiting')}><h2><Tag kind="warn">{t('ap_waiting')}</Tag></h2>
    <ul>{items.map(q => <li key={q.id}><RequestText p={p} q={q} /><RequestActions p={p} q={q} act={act} /></li>)}</ul></section>}{act.dialogs}</>;
}

// Open requests the person sees in the project, for the menu. stamp: read again when the project was
export function useOpenRequests(url, on, stamp) {
  const [n, setN] = useState(0), { pathname } = useLocation();
  const read = () => { if (on) api.get(url + '/approvals/count').then(r => setN(r.open), () => {}); };
  useLive('notifications', read);
  useLive('sync', read);
  useEffect(read, [url, on, stamp, pathname]);           // eslint-disable-line react-hooks/exhaustive-deps
  return on ? n : 0;
}
