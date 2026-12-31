import { useEffect, useState } from 'react';
import ProgressCurve from '../components/ProgressCurve.jsx';
import { Bar, Check, Loaded, Pct, ProjectStatus, Schedule as State, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { Logo, useBranding } from '../lib/branding.jsx';
import { useSession } from '../lib/session.jsx';
import '../styles/report.css';

const PARTS = ['structure', 'curve', 'milestones', 'people'], TASKS = ['none', 'late', 'open', 'all'], KEY = 'pmp.report';
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };

// What is on the screen is what is printed; the browser saves it as PDF (styles/report.css, @media print).
export default function Report({ p }) {
  const { t, lang } = useI18n(), { show, attempt } = useToast();
  const [f, setF] = useState(() => ({ ...Object.fromEntries(PARTS.map(k => [k, true])), tasks: 'late', ...saved() })), [busy, setBusy] = useState(false);
  const state = useLoad(() => api.get(p.url + '/report' + qs({ tasks: f.tasks })), [p.url, f.tasks]);
  const set = x => { const next = { ...f, ...x }; setF(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ } };
  // the title of the page is the name the browser gives the PDF
  const print = () => { const old = document.title; document.title = `${p.project.code}-report-${state.data.schedule.today}`; window.addEventListener('afterprint', () => { document.title = old; }, { once: true }); window.print(); };
  const excel = async () => {
    setBusy(true);
    await attempt(async () => {
      const res = await fetch(`/api${p.url}/report.xlsx?lang=${lang}`, { credentials: 'same-origin' });
      if (!res.ok) { const data = await res.json().catch(() => ({})); throw Object.assign(new Error(data.error), { code: data.error ?? 'http_' + res.status, status: res.status, data }); }
      const url = URL.createObjectURL(await res.blob()), a = Object.assign(document.createElement('a'), { href: url, download: /filename="([^"]+)"/.exec(res.headers.get('content-disposition'))?.[1] ?? 'report.xlsx' });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, null);
    setBusy(false);
  };
  useEffect(() => { document.documentElement.classList.add('report-page'); return () => document.documentElement.classList.remove('report-page'); }, []);
  return (
    <>
      <div className="card rp-options no-print">
        <fieldset className="plain"><legend>{t('rp_parts')}</legend><div className="row">{PARTS.map(k => <Check key={k} label={t('rp_' + k)} value={f[k]} onChange={v => set({ [k]: v })} />)}
          <select aria-label={t('rp_tasks')} value={f.tasks} onChange={e => set({ tasks: e.target.value })}>{TASKS.map(k => <option key={k} value={k}>{t('rp_tasks')}: {t('rp_' + k)}</option>)}</select></div></fieldset>
        <div className="row"><button className="btn primary" disabled={!state.data || state.loading} onClick={print}>{t('rp_pdf')}</button><button className="btn" disabled={busy} onClick={excel}>{t(busy ? 'rp_excel_busy' : 'rp_excel')}</button></div>
        <p className="muted small">{t('rp_hint')}</p>
      </div>
      <Loaded state={state}>{d => <Paper p={p} d={d} f={f} />}</Loaded>
    </>
  );
}

function Paper({ p, d, f }) {
  const { t, nm, day, lang } = useI18n(), brand = useBranding(), { user } = useSession(), s = d.schedule;
  const gap = s.planned_now === null || s.pct === null ? null : Math.round((s.pct - s.planned_now) * 10) / 10;
  return (
    <article className="paper">
      <header className="rp-head"><div><p className="muted">{t('rp_title')}</p><h1>{nm(p.project)}</h1><p><bdi className="code">{p.project.code}</bdi> <ProjectStatus status={p.project.status} /></p><p className="muted small">{t('rp_made', { day: day(s.today), by: user.full_name })}</p></div>
        <div className="rp-brand">{brand.logo && <Logo src={brand.logo} />}<strong>{brand['name_' + lang] || t('app')}</strong></div></header>
      <dl className="rp-figures">
        <div><dt>{t('progress')}</dt><dd className="fig"><Pct value={s.pct} /></dd><dd className="muted small">{t('done_of', { done: d.tree.done, total: d.tree.tasks })}</dd></div>
        <div><dt>{t('planned_now')}</dt><dd className="fig"><Pct value={s.planned_now} /></dd>{gap !== null && <dd className="muted small">{t('gap')}: <bdi className="num">{gap > 0 ? '+' : ''}{gap}</bdi> {t('points')}</dd>}</div>
        <div><dt>{t('forecast_date')}</dt><dd className="fig">{s.forecast ? day(s.forecast) : '—'}</dd>{s.late !== null && <dd className={'small ' + (s.late > 0 ? 'bad-text' : 'muted')}>{s.late > 0 ? t('forecast_late', { n: s.late }) : t('forecast_ok')}</dd>}</div>
        <div><dt>{t('due_date')}</dt><dd className="fig">{day(p.project.due_date)}</dd><dd className="muted small">{t('start_date')}: {day(p.project.start_date)}</dd></div>
      </dl>
      <p className="row rp-states">{['overdue', 'at_risk', 'on_track', 'no_date', 'done'].map(k => <span key={k}>{t('s_' + k)}: <strong className="num">{s.counts[k] ?? 0}</strong></span>)}</p>
      {f.curve && s.curve.length > 0 && s.pct !== null && <section className="keep"><h2>{t('curve_title')}</h2><div className="rp-curve"><ProgressCurve d={s} /></div></section>}
      {f.structure && d.tree.groups.length > 0 && <section><h2>{t('rp_structure')}</h2><table className="rp-table"><thead><tr><th>{p.level('component')}</th><th>{t('rp_done_n')}</th><th className="rp-bar">{t('progress')}</th></tr></thead>
        {d.tree.groups.map(g => <tbody key={g.id}><tr className="rp-group"><th scope="rowgroup" colSpan={2}>{nm(g)}</th><td><Value v={g.pct} label={nm(g)} /></td></tr>
          {g.components.map(c => <tr key={c.id}><td>{nm(c)}</td><td className="num nowrap"><bdi dir="ltr">{c.done} / {c.tasks}</bdi></td><td><Value v={c.pct} label={nm(c)} /></td></tr>)}</tbody>)}</table></section>}
      {f.milestones && s.milestones.length > 0 && <section><h2>{t('milestones')}</h2><table className="rp-table"><thead><tr><th>{t('milestones')}</th><th>{t('planned_due')}</th><th>{t('done_date')}</th><th>{t('schedule_state')}</th></tr></thead>
        <tbody>{s.milestones.map(m => <tr key={m.id}><td>{nm(m)}</td><td className="nowrap">{day(m.due_date)}</td><td className="nowrap">{day(m.done_date)}</td><td><State s={m.schedule} milestone /></td></tr>)}</tbody></table></section>}
      {f.people && d.people.length > 0 && <section><h2>{t('rp_people')}</h2><table className="rp-table"><thead><tr><th>{t('assignee')}</th>{['open', 'overdue', 'risk', 'done'].map(k => <th key={k}>{t(`rp_${k}_n`)}</th>)}<th>{t('rp_hours')}</th></tr></thead>
        <tbody>{d.people.map(x => <tr key={x.id ?? 0}><td>{x.name ?? t('unassigned')}</td><td className="num">{x.open}</td><td className={'num' + (x.overdue ? ' bad-text' : '')}>{x.overdue}</td><td className="num">{x.at_risk}</td><td className="num">{x.done}</td><td className="num">{x.hours_left ?? '—'}</td></tr>)}</tbody></table></section>}
      {f.tasks !== 'none' && <section><h2>{t('rp_tasks')}: {t('rp_' + f.tasks)} <span className="muted small">{t('rp_count', { n: d.tasks.length })}</span></h2>
        {d.tasks.length ? <table className="rp-table"><thead><tr><th>{t('rp_tasks')}</th><th>{t('assignee')}</th><th>{t('planned_due')}</th><th>{t('percent')}</th><th>{t('schedule_state')}</th></tr></thead>
          {[...Map.groupBy(d.tasks, x => x.component_id)].map(([id, list]) => <tbody key={id}><tr className="rp-group"><th scope="rowgroup" colSpan={5}>{nm(list[0], 'group')} › {nm(list[0], 'component')}</th></tr>
            {list.map(x => <tr key={x.id}><td><bdi className="code nowrap">{p.project.code}-{x.number}</bdi> <span dir="auto">{nm(x, 'title')}</span></td><td>{x.assignee ?? '—'}</td><td className="nowrap">{day(x.planned_due)}</td><td className="num"><Pct value={x.percent} /></td><td><State s={x.schedule} /></td></tr>)}</tbody>)}</table>
          : <p className="muted">{t('rp_no_tasks')}</p>}</section>}
    </article>
  );
}
const Value = ({ v, label }) => <div className="rp-value"><Bar value={v} label={label} /><Pct value={v} /></div>;
