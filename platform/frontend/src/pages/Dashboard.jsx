import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bar, Loaded, Pct, ProjectStatus, Schedule as State, Tag, useLoad } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import '../styles/dashboard.css';

const RUNNING = ['active', 'planning'], STATUSES = [...RUNNING, 'on_hold', 'done'], MILESTONES = 10, PEOPLE = 15;
// columns: what each one sorts by, and the order of the first click (1: smallest first)
const COLUMNS = [['name', 'project', 1], ['pct', 'progress', 1], ['gap', 'gap', 1], ['due_date', 'due_date', 1], ['forecast', 'forecast_date', 1], ['overdue', 's_overdue', -1], ['at_risk', 's_at_risk', -1]];

// All projects of the person side by side. The figures come from the server as on the pages of each project.
export default function Dashboard() {
  const { t, time } = useI18n();
  const state = useLoad(async () => ({ ...await api.get('/dashboard'), at: new Date().toISOString() }), []), { reload } = state;
  useEffect(() => { window.addEventListener('focus', reload); return () => window.removeEventListener('focus', reload); }, [reload]);
  return (
    <>
      <div className="head"><h1>{t('dashboard')}</h1>{state.data && <span className="muted small dash-at" role="status">{t('da_updated', { time: time(state.data.at) })}</span>}<button className="btn" onClick={reload}>{t('da_refresh')}</button></div>
      <Loaded state={state}>{d => (d.projects.length ? <><Figures d={d} /><Projects d={d} /><div className="two-col dash-more"><Milestones d={d} /><People d={d} /></div></>
        : <div className="empty"><h2>{t('da_none')}</h2><p className="muted">{t('da_none_note')}</p></div>)}</Loaded>
    </>
  );
}

function Figures({ d }) {
  const { t } = useI18n(), f = d.figures, asked = d.projects.filter(p => p.requests);
  const fig = (label, n, bad) => <><dt>{label}</dt><dd className={'fig num' + (bad && n ? ' bad-text' : '')}>{n}</dd></>;
  return (
    <>
      <dl className="card figures dash-figures">
        <div>{fig(t('da_active'), f.active)}{f.planning > 0 && <dd className="muted small">{t('da_planning_n', { n: f.planning })}</dd>}</div>
        <div>{fig(t('da_overdue'), f.overdue, true)}</div>
        <div>{fig(t('da_at_risk'), f.at_risk)}</div>
        <div>{fig(t('da_soon', { n: d.ahead }), f.milestones_soon)}{f.milestones_late > 0 && <dd className="small bad-text">{t('da_late_n', { n: f.milestones_late })}</dd>}</div>
        <div>{fig(t('da_requests'), f.requests)}{asked.length > 0 && <dd className="small row">{asked.slice(0, 3).map(p => <Link key={p.id} to={`/projects/${p.id}/approvals`}><bdi>{p.code}</bdi></Link>)}{asked.length > 3 && <bdi className="muted" dir="ltr">+{asked.length - 3}</bdi>}</dd>}</div>
      </dl>
      <p className="muted small">{t('da_scope')}</p>
    </>
  );
}

function Projects({ d }) {
  const { t, nm, day, lang } = useI18n();
  const [params, setParams] = useSearchParams(), status = params.get('status') ?? '', by = params.get('sort') ?? '';
  // in the address, so that Back from a project returns to the same table
  const set = (k, v) => setParams(q => { const n = new URLSearchParams(q); v ? n.set(k, v) : n.delete(k); return n; }, { replace: true });
  const column = COLUMNS.find(([k]) => k === by.replace(/^-/, '')), dir = column && column[2] * (by.startsWith('-') ? -1 : 1);
  const rows = d.projects.filter(p => (status === 'all' ? true : STATUSES.includes(status) ? p.status === status : RUNNING.includes(p.status)));
  if (column) {
    const value = p => (column[0] === 'name' ? nm(p) : p[column[0]]), cmp = new Intl.Collator(lang, { numeric: true }).compare;
    rows.sort((a, b) => { const x = value(a), y = value(b); return (x === null) - (y === null) || (x === null ? 0 : dir * (typeof x === 'string' ? cmp(x, y) : x - y)); });
  }
  const sort = k => set('sort', by === k ? '-' + k : k);
  const count = (p, k) => (p[k] ? <Link className={'num' + (k === 'overdue' ? ' bad-text' : '')} aria-label={`${t('s_' + k)}: ${p[k]} (${nm(p)})`} to={`/projects/${p.id}/tasks?schedule=${k}`}>{p[k]}</Link> : <span className="num muted">0</span>);
  return (
    <section className="block">
      <div className="toolbar dash-tools"><h2>{t('projects')} <span className="muted small num">{rows.length}</span></h2>
        <select aria-label={t('status')} value={status} onChange={e => set('status', e.target.value)}><option value="">{t('status')}: {t('da_running')}</option><option value="all">{t('status')}: {t('all')}</option>{STATUSES.map(s => <option key={s} value={s}>{t('status_' + s)}</option>)}</select>
        <select aria-label={t('order_by')} value={by} onChange={e => set('sort', e.target.value)}><option value="">{t('da_order', { by: t('da_order_attention') })}</option>{COLUMNS.map(([k, label]) => <option key={k} value={k}>{t('da_order', { by: t(label) })}</option>)}
          {column && by.startsWith('-') && <option value={by}>{t('da_reversed', { by: t(column[1]) })}</option>}</select></div>
      {!column && <p className="muted small">{t('da_rule', { n: d.behind_gap })}</p>}
      {rows.length ? <div className="table-wrap"><table className="dash">
        <thead><tr>{COLUMNS.map(([k, label]) => <th key={k} aria-sort={column?.[0] === k ? (dir > 0 ? 'ascending' : 'descending') : undefined}><button type="button" title={t('da_sort', { by: t(label) })} onClick={() => sort(k)}>{t(label)}<span aria-hidden="true">{column?.[0] === k ? (dir > 0 ? '↑' : '↓') : ''}</span></button></th>)}</tr></thead>
        <tbody>{rows.map(p => (
          <tr key={p.id}>
            <td className="dash-name"><Link to={'/projects/' + p.id}><strong>{nm(p)}</strong></Link><span className="row"><bdi className="code">{p.code}</bdi><ProjectStatus status={p.status} />{p.behind.length > 0 && <Tag kind="bad">{t('da_behind')}</Tag>}</span>
              {p.requests > 0 && <Link className="small" to={`/projects/${p.id}/approvals`}>{t('da_requests_n', { n: p.requests })}</Link>}</td>
            <td className="dash-progress" data-label={t('progress')}><div><div className="dash-bar"><Bar value={p.pct} label={`${t('progress')}: ${nm(p)}`} />{p.planned_now !== null && <i style={{ insetInlineStart: `${p.planned_now}%` }} />}</div>
              <span className="row between"><Pct value={p.pct} />{p.planned_now !== null && <span className="muted small">{t('planned')}: <Pct value={p.planned_now} /></span>}</span></div></td>
            <td data-label={t('gap')}>{p.gap === null ? '—' : <span className={'nowrap' + (p.behind.includes('plan') ? ' bad-text' : '')}><bdi className="num" dir="ltr">{p.gap > 0 ? '+' : ''}{p.gap}</bdi> <span className="small">{t('points')}</span></span>}</td>
            <td data-label={t('due_date')}><div><span className="nowrap">{day(p.due_date)}</span>{p.behind.includes('date') && p.due_date < d.today && <div className="small bad-text">{t('da_passed')}</div>}</div></td>
            <td data-label={t('forecast_date')}><div><span className="nowrap">{day(p.forecast)}</span>{p.late > 0 && <div className={'small' + (p.behind.includes('date') ? ' bad-text' : ' muted')}>{t('forecast_late', { n: p.late })}</div>}</div></td>
            <td data-label={t('s_overdue')}>{count(p, 'overdue')}</td><td data-label={t('s_at_risk')}>{count(p, 'at_risk')}</td>
          </tr>))}</tbody>
      </table></div> : <p className="empty muted">{t('da_no_match')}</p>}
    </section>
  );
}

// The first rows of a long list, and a button for all of them.
function useFirst(list, n) {
  const { t } = useI18n(), [all, setAll] = useState(false);
  return [all ? list : list.slice(0, n), list.length > n && <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('da_fewer') : t('da_all', { n: list.length })}</button>];
}

function Milestones({ d }) {
  const { t, nm, day } = useI18n(), [list, more] = useFirst(d.milestones, MILESTONES);
  return (
    <section className="card"><h2>{t('da_milestones')}</h2>
      {list.length ? <><p className="muted small">{t('da_milestones_hint', { n: d.ahead })}</p><ul className="notes flat">{list.map(m => <li key={m.id} className="row between top-align dash-stone"><span><Link to={`/projects/${m.project.id}/schedule`}>{nm(m)}</Link>
        <span className="muted small block-line"><bdi>{nm(m.project)}</bdi> · <bdi className="nowrap">{day(m.due_date)}</bdi></span></span><span><State s={m.schedule} milestone /></span></li>)}</ul>{more}</> : <p className="muted">{t('da_no_milestones')}</p>}</section>
  );
}

function People({ d }) {
  const { t } = useI18n(), [list, more] = useFirst(d.people.filter(x => x.id !== null), PEOPLE), nobody = d.people.filter(x => x.id === null);
  return (
    <section className="card"><h2>{t('da_people')}</h2>
      {d.people.length ? <><p className="muted small">{t('da_people_hint')}</p><div className="table-wrap"><table className="dash-people"><thead><tr><th>{t('assignee')}</th><th>{t('rp_open_n')}</th><th>{t('s_overdue')}</th><th>{t('s_at_risk')}</th></tr></thead>
        <tbody>{[...list, ...nobody].map(x => <tr key={x.id ?? 0}><td>{x.id === null ? <span className="muted">{t('unassigned')}</span> : <bdi>{x.name}</bdi>}</td><td className="num">{x.open}</td><td className={'num' + (x.overdue ? ' bad-text' : '')}>{x.overdue}</td><td className="num">{x.at_risk}</td></tr>)}</tbody></table></div>{more}</> : <p className="muted">{t('da_no_people')}</p>}</section>
  );
}
