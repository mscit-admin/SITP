import { useState } from 'react';
import { Link } from 'react-router-dom';
import ProgressCurve from '../components/ProgressCurve.jsx';
import { Confirm, Dialog, Form, Input, Loaded, Pct, Schedule as State, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';

const STATES = ['overdue', 'at_risk', 'on_track', 'no_date', 'done'];

export default function Schedule({ p }) {
  const { t, nm, day } = useI18n(), { attempt } = useToast();
  const state = useLoad(() => api.get(p.url + '/schedule'), [p.url]);
  const [form, setForm] = useState(null), [ask, setAsk] = useState(null);
  const edit = p.can('time.set') && p.editable, tasks = `/projects/${p.id}/tasks`;
  const run = async fn => { await attempt(fn); setAsk(null); await state.reload(); };
  return (
    <Loaded state={state}>{d => {
      const gap = d.planned_now === null || d.pct === null ? null : Math.round((d.pct - d.planned_now) * 10) / 10;
      return (
        <>
          <dl className="card figures">
            <div><dt>{t('progress')}</dt><dd className="fig"><Pct value={d.pct} /></dd></div>
            <div><dt>{t('planned_now')}</dt><dd className="fig"><Pct value={d.planned_now} /></dd>
              {gap !== null && <dd className="muted small">{t('gap')}: <bdi className="num">{gap > 0 ? '+' : ''}{gap}</bdi> {t('points')}</dd>}</div>
            <div><dt>{t('forecast_date')}</dt>{d.forecast ? <dd className="fig">{day(d.forecast)}</dd> : <dd className="muted small">{t('no_forecast')}</dd>}
              {d.late !== null && <dd className={'small ' + (d.late > 0 ? 'bad-text' : 'muted')}>{d.late > 0 ? t('forecast_late', { n: d.late }) : t('forecast_ok')}</dd>}
              {d.forecast && d.pace !== null && d.pct < 100 && <dd className="muted small">{t('pace')}: {t('pace_value', { n: d.pace })}</dd>}</div>
            <div><dt>{t('due_date')}</dt><dd className="fig">{day(d.due_date)}</dd></div>
            {d.effort.total > 0 && <div><dt>{t('effort')}</dt><dd className="fig"><bdi className="num">{d.effort.left}</bdi></dd><dd className="muted small">{t('effort_value', d.effort)}</dd>
              {d.effort.missing > 0 && <dd className="muted small">{t('effort_missing', { n: d.effort.missing })}</dd>}</div>}
          </dl>
          <section className="card block"><h2>{t('curve_title')}</h2>
            {d.curve.length && d.pct !== null ? <ProgressCurve d={d} /> : <p className="muted">{t('no_plan')}</p>}
            {d.undated > 0 && <p className="muted small">{t('undated_note', { n: d.undated })}</p>}</section>
          <div className="two-col">
            <section className="card"><h2>{t('attention')}</h2>
              <p className="row">{STATES.filter(s => d.counts[s]).map(s => <Link key={s} to={`${tasks}?schedule=${s}`}>{t('s_' + s)}: <bdi className="num">{d.counts[s]}</bdi></Link>)}</p>
              {d.attention.length ? <ul className="notes">{d.attention.map(x => <li key={x.id} className="row between top-align"><span><Link to={`${tasks}?component=${x.component_id}&schedule=${x.schedule.state}`}>{nm(x, 'title')}</Link>
                <span className="muted small block-line"><bdi>{x.assignee_name ?? t('unassigned')}</bdi> · {day(x.planned_due)} · <Pct value={x.percent} /></span></span><span><State s={x.schedule} /></span></li>)}</ul>
                : <p className="muted">{t('no_attention')}</p>}</section>
            <section className="card"><div className="row between"><h2>{t('milestones')}</h2>{edit && <button className="btn small" onClick={() => setForm({})}>{t('add_milestone')}</button>}</div>
              {d.milestones.length ? <ul className="notes">{d.milestones.map(m => <li key={m.id} className="row between top-align"><span><strong>{nm(m)}</strong>
                <span className="muted small block-line">{t('planned_due')}: {day(m.due_date)}{m.done_date && <> · {t('done_date')}: {day(m.done_date)}</>}</span>
                {edit && <span className="row">{!m.done_date && <button className="btn small" onClick={() => run(() => api.patch(`${p.url}/milestones/${m.id}`, { done_date: d.today }))}>{t('mark_done')}</button>}
                  <button className="btn small" onClick={() => setForm(m)}>{t('edit')}</button><button className="btn small" onClick={() => setAsk(m)}>{t('archive')}</button></span>}</span>
                <span><State s={m.schedule} milestone /></span></li>)}</ul> : <p className="muted">{t('no_milestones')}</p>}</section>
          </div>
          {form && <MilestoneForm p={p} item={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); state.reload(); }} />}
          {ask && <Confirm title={t('archive_ask', { name: nm(ask) })} action={t('archive')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.post(`${p.url}/milestones/${ask.id}/archive`))} />}
        </>
      );
    }}</Loaded>
  );
}

function MilestoneForm({ p, item, onClose, onSaved }) {
  const { t, nm } = useI18n();
  const [f, set] = useState({ name_ar: item.name_ar ?? '', name_en: item.name_en ?? '', due_date: item.due_date ?? '', done_date: item.done_date ?? '' });
  const on = k => v => set({ ...f, [k]: v });
  return (
    <Dialog title={item.id ? `${t('edit')}: ${nm(item)}` : t('add_milestone')} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => { await (item.id ? api.patch(`${p.url}/milestones/${item.id}`, f) : api.post(p.url + '/milestones', f)); onSaved(); }}>
        <Input label={t('name_ar')} dir="rtl" required value={f.name_ar} onChange={on('name_ar')} />
        <Input label={t('name_en')} dir="ltr" required value={f.name_en} onChange={on('name_en')} />
        <div className="two-col tight"><Input label={t('planned_due')} type="date" required value={f.due_date} onChange={on('due_date')} />
          <Input label={t('done_date')} type="date" value={f.done_date} onChange={on('done_date')} /></div>
      </Form>
    </Dialog>
  );
}
