import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RequestActions, RequestText, useDecisions, useRequestError, WaitNote } from '../components/Requests.jsx';
import { TaskKey, taskUrl } from '../components/TaskBits.jsx';
import { Check, Loaded, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useLive } from '../lib/live.jsx';
import { useSession } from '../lib/session.jsx';

// Requests to change tasks: those who may approve see all of the project, the others their own.
export default function Approvals({ p }) {
  const { t, nm } = useI18n(), { show } = useToast(), { user } = useSession(), errText = useRequestError();
  const state = useLoad(() => api.get(p.url + '/approvals'), [p.url]);
  const [picked, setPicked] = useState([]), [failed, setFailed] = useState({}), [busy, setBusy] = useState(false);
  const refresh = () => Promise.all([state.reload(), p.reload()]), act = useDecisions(p, refresh), approver = p.can('task.approve');
  useLive('notifications', state.reload);
  useLive('sync', state.reload);

  const mayPick = q => approver && p.editable && !q.lost && !q.task.archived && q.requester_id !== user.id;
  const many = async rows => {
    setBusy(true);
    try {
      const { results } = await api.post(p.url + '/approvals/approve', { requests: rows.map(q => ({ id: q.id, revision: q.revision })) }), bad = results.filter(r => r.error);
      setFailed(Object.fromEntries(bad.map(r => [r.id, errText({ code: r.error, data: r })])));
      show([t('ap_done_n', { n: results.length - bad.length }), bad.length > 0 && t('ap_failed_n', { n: bad.length })].filter(Boolean).join(' · '), bad.length > 0);
    } catch (e) { show(errText(e), true); }
    setPicked([]);
    await refresh();
    setBusy(false);
  };
  const title = q => <div className="t-meta"><TaskKey code={p.project.code} number={q.task.number} projectId={p.project.id} /><Link className="t-title" dir="auto" to={taskUrl(p.project.id, q.task.number)}>{nm(q.task, 'title')}</Link>{q.task.archived && <Tag>{t('archived')}</Tag>}</div>;
  return (
    <Loaded state={state}>{({ open, decided, total }) => {
      const free = open.filter(mayPick), chosen = free.filter(q => picked.includes(q.id));
      return (
        <div className="ap-page">
          <WaitNote p={p} />
          <section className="card">
            <div className="ap-head"><h2>{t(approver ? 'ap_open' : 'ap_mine')}</h2>
              {free.length > 1 && <Check label={t('ap_select_all')} value={chosen.length === free.length} onChange={v => setPicked(v ? free.map(q => q.id) : [])} />}
              {chosen.length > 0 && <button className="btn primary" disabled={busy} onClick={() => many(chosen)}>{t('ap_approve_n', { n: chosen.length })}</button>}</div>
            {total > open.length && <p className="muted small">{t('ap_first', { n: open.length, total })}</p>}
            {open.length ? <ul className="ap-list">{open.map(q => (
              <li key={q.id}>{mayPick(q) ? <input type="checkbox" aria-label={t('ap_select', { key: `${p.project.code}-${q.task.number}` })} checked={picked.includes(q.id)} onChange={e => setPicked(e.target.checked ? [...picked, q.id] : picked.filter(i => i !== q.id))} /> : <span />}
                <div className="ap-body">{title(q)}<RequestText p={p} q={q} />{failed[q.id] && <p className="form-error" role="alert">{failed[q.id]}</p>}</div>
                <div className="ap-act"><RequestActions p={p} q={q} act={act} busy={busy} /></div></li>
            ))}</ul> : <p className="empty muted">{t(approver ? 'ap_none' : 'ap_none_mine')}</p>}
          </section>
          <section className="card">
            <h2>{t('ap_history')}</h2>
            {decided.length ? <ul className="ap-list">{decided.map(q => (
              <li key={q.id}><span /><div className="ap-body">{title(q)}<RequestText p={p} q={q} /></div><div className="ap-act"><Tag kind={q.status === 'approved' ? 'good' : 'bad'}>{t('ap_tag_' + q.status)}</Tag></div></li>
            ))}</ul> : <p className="muted">{t('ap_no_history')}</p>}
          </section>
          {act.dialogs}
        </div>
      );
    }}</Loaded>
  );
}
