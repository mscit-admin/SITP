import { useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon.jsx';
import { Days, LeaveForm, LeaveList } from '../components/Leave.jsx';
import Presence from '../components/Presence.jsx';
import { Area, Dialog, Form, Input, Loaded, Select, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { download } from '../lib/download.js';
import { useLive } from '../lib/live.jsx';
import { useSession } from '../lib/session.jsx';
import '../styles/attendance.css';

const TYPES = ['annual', 'sick', 'emergency', 'unpaid', 'mission', 'other'];
const hours = n => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
const lateText = (t, n) => t('at_late_by', { n: n < 60 ? t('at_min', { n }) : t('at_hour', { n: hours(n) }) });
const Hours = ({ n }) => <bdi dir="ltr" className="num">{n ? hours(n) : '—'}</bdi>;

export default function Attendance() {
  const { t } = useI18n(), { mine, team } = useSession().user.attendance, { search } = useLocation(), month = new URLSearchParams(search).get('month');
  const tabs = [...(mine ? [['', 'at_mine']] : []), ...(team ? [['/team', 'at_team'], ['/month', 'at_month'], ['/leave', 'at_leave_plan']] : [])];
  return (
    <>
      <div className="head"><h1>{t('attendance')}</h1></div>
      {tabs.length > 1 && <nav className="tabs" aria-label={t('attendance')}>{tabs.map(([to, l]) => <NavLink key={to} end={!to} to={'/attendance' + to + (month && to !== '/team' ? qs({ month }) : '')}>{t(l)}</NavLink>)}</nav>}
      <Routes>
        {mine && <Route index element={<Mine />} />}
        {team && <><Route path="team" element={<Team />} /><Route path="month" element={<Month />} /><Route path="leave" element={<Plan />} /><Route path="person/:id" element={<Person />} /></>}
        <Route path="*" element={<Navigate to={'/attendance' + (mine ? '' : '/team')} replace />} />
      </Routes>
    </>
  );
}

// The month of the page is in its address. → [month or null for now, the control]
function useMonth(shown) {
  const { t, lang } = useI18n(), [params, setParams] = useSearchParams(), month = params.get('month') ?? undefined, now = shown ?? month;
  const go = n => { const [y, m] = now.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); setParams({ month: d.toISOString().slice(0, 7) }, { replace: true }); };
  const name = now && new Date(now + '-01T00:00:00').toLocaleDateString(lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric' });
  return [month, now && <div className="row at-month"><button className="btn small" aria-label={t('at_prev')} title={t('at_prev')} onClick={() => go(-1)}><Icon name="back" /></button><strong aria-live="polite">{name}</strong><button className="btn small at-next" aria-label={t('at_next')} title={t('at_next')} onClick={() => go(1)}><Icon name="back" /></button>{month && <button className="link" onClick={() => setParams({}, { replace: true })}>{t('at_this')}</button>}</div>];
}
const Figures = ({ items }) => <dl className="figures at-figures">{items.map(([label, value, bad]) => <div key={label}><dt>{label}</dt><dd className={'fig num' + (bad ? ' bad-text' : '')}>{value}</dd></div>)}</dl>;

// ---- one's own ----
function Mine() {
  const { t } = useI18n(), [params] = useSearchParams(), month = params.get('month') ?? '';
  const state = useLoad(() => api.get('/attendance/mine' + qs({ month })), [month]), [, picker] = useMonth(state.data?.month), [asking, setAsking] = useState(false), [note, setNote] = useState(null);
  useLive('notifications', state.reload);
  return (
    <Loaded state={state}>{d => (
      <div className="at-page">
        <div className="two-col">
          <section className="card"><h2>{t('at_today')}</h2><Presence now={d.now} onChange={state.reload} /></section>
          <section className="card"><h2>{t('at_told')}</h2><p>{t(d.rules.by_sign_in ? 'at_told_in' : 'at_told_button')} {t('at_told_not')}</p>
            <p>{d.manager ? t('at_told_who', { name: d.manager }) : t('at_told_admins')} {t('at_told_open')}</p><p className="muted small">{t('at_told_hours', { start: d.rules.day_start, end: d.rules.day_end, n: d.rules.grace })}</p></section>
        </div>
        <section><div className="group-head"><h2>{t('lv_mine')}</h2><button className="btn primary" onClick={() => setAsking(true)}>{t('lv_new')}</button></div>
          <Balance b={d.balance} /><p className="muted small">{t('lv_no_carry')}</p><LeaveList own items={d.requests} onDone={state.reload} /></section>
        <section><div className="group-head"><h2>{t('at_my_month')}</h2>{picker}</div><Totals t={t} x={d.totals} /><DayTable days={d.days} today={d.today} act={x => x.day <= d.today && <button className="btn small" aria-label={`${t(x.note ? 'edit' : 'at_note_add')}: ${x.day}`} onClick={() => setNote(x)}>{t('at_note')}</button>} /></section>
        {asking && <LeaveForm onClose={() => setAsking(false)} onSaved={() => { setAsking(false); state.reload(); }} />}
        {note && <NoteForm d={note} onClose={() => setNote(null)} onSaved={() => { setNote(null); state.reload(); }} />}
      </div>
    )}</Loaded>
  );
}
const Balance = ({ b }) => { const { t } = useI18n(); return <Figures items={[[t('lv_allowance', { year: b.year }), b.allowance], [t('lv_used'), b.used], [t('lv_asked'), b.asked], [t('lv_left'), <bdi key="n" dir="ltr">{b.remaining}</bdi>, b.remaining < 0]]} />; };
function Totals({ t, x }) {
  const leave = TYPES.filter(k => x.leave[k]);
  return <><Figures items={[[t('at_t_present'), x.present], [t('at_t_hours'), <Hours key="h" n={x.minutes} />], ...(x.unconfirmed ? [[t('at_t_unconfirmed'), <Hours key="u" n={x.unconfirmed_minutes} />]] : []), [t('at_t_late'), x.late], [t('at_t_absent'), x.absent, x.absent > 0]]} />
    {leave.length > 0 && <p className="row">{leave.map(k => <span key={k}>{t('leave_type_' + k)}: <strong className="num">{x.leave[k]}</strong></span>)}{x.leave.mission > 0 && <span className="muted small">{t('at_mission_counts')}</span>}</p>}</>;
}
function NoteForm({ d, onClose, onSaved }) {
  const { t, day } = useI18n(), { show } = useToast(), [note, setNote] = useState(d.note ?? '');
  return <Dialog title={t('at_note_of', { day: day(d.day) })} onClose={onClose}><Form onCancel={onClose} onSubmit={async () => { await api.put('/attendance/notes/' + d.day, { note }); show(t('saved')); onSaved(); }}>
    <Area label={t('at_note_label')} maxLength={500} dir="auto" value={note} onChange={setNote} /><p className="muted small">{t('at_note_d')}</p></Form></Dialog>;
}

// ---- a month of one person, day by day ----
const STATE = { present: 'good', leave: 'info', absent: 'bad' };
function Times({ p, day }) {
  const { t } = useI18n(), over = p.end && p.end.slice(0, 10) > day;
  return <div className="nowrap at-times"><bdi dir="ltr" className="num">{p.start.slice(11)} – {p.end ? p.end.slice(11) : t('at_now')}</bdi>{over && <small className="muted"> ({t('at_next_day')})</small>}{p.end && !p.confirmed && <> <span title={t('at_unconfirmed_d')}><Tag kind="warn">{t('at_unconfirmed')}</Tag></span></>}</div>;
}
function DayTable({ days, today, act }) {
  const { t, shortDay, weekday } = useI18n(), shown = days.filter(d => d.day <= today || d.leave);
  if (!shown.length) return <p className="muted">{t('at_nothing')}</p>;
  return (
    <div className="table-wrap"><table className="at-days">
      <thead><tr><th>{t('at_day')}</th><th>{t('at_state')}</th><th>{t('at_times')}</th><th>{t('at_hours')}</th><th>{t('actions')}</th></tr></thead>
      <tbody>{shown.map(d => (
        <tr key={d.day} className={d.state === 'off' && !d.note ? 'at-off' : ''}>
          <td><span className="nowrap">{shortDay(d.day)}</span><div className="muted small">{weekday(new Date(d.day + 'T00:00:00').getDay())}</div></td>
          <td>{t('at_s_' + d.state) && <Tag kind={STATE[d.state]}>{d.leave ? t('leave_type_' + d.leave) : t('at_s_' + d.state)}</Tag>}{d.late !== null && <div className="small at-late">{lateText(t, d.late)}</div>}</td>
          <td>{d.presences.map(p => <Times key={p.id} p={p} day={d.day} />)}{d.note && <p className="pre small at-note" dir="auto">{t('at_note')}: {d.note}</p>}<Changes items={d.changes} /></td>
          <td><Hours n={d.minutes + d.unconfirmed_minutes} /></td>
          <td>{act(d)}</td>
        </tr>))}</tbody>
    </table></div>
  );
}
function Changes({ items }) {
  const { t, time } = useI18n(), range = x => <bdi dir="ltr" className="num">{x.start.replace('T', ' ')} – {x.end?.replace('T', ' ') ?? '…'}</bdi>;
  return items.length > 0 && <details className="at-changes"><summary>{t('at_corrected')}</summary><ul>{items.map((c, i) => <li key={i}><div>{t(!c.before ? 'at_h_add' : c.after ? 'at_h_edit' : 'at_h_remove', { who: c.by })} · {time(c.at)}</div>
    {c.before && <div><s>{range(c.before)}</s></div>}{c.after && <div>{range(c.after)}</div>}<div className="pre" dir="auto">{c.reason}</div></li>)}</ul></details>;
}

// ---- the team ----
const STATES = ['present', 'waiting', 'left', 'leave', 'off'], TONE = { present: 'good', leave: 'info', waiting: 'warn' };
function Team() {
  const { t, day } = useI18n(), state = useLoad(() => api.get('/attendance/team/today'), []), [only, setOnly] = useState('');
  useLive('notifications', state.reload);
  return (
    <Loaded state={state}>{({ people, waiting }) => {
      const n = k => people.filter(p => (k === 'late' ? p.late !== null : p.state === k)).length, list = people.filter(p => !only || (only === 'late' ? p.late !== null : p.state === only));
      return (
        <div className="at-page">
          {waiting.length > 0 && <section className="card"><h2>{t('lv_waiting')} <span className="count num">{waiting.length}</span></h2><LeaveList names items={waiting} onDone={state.reload} /></section>}
          {!people.length ? <p className="empty muted">{t('at_nobody')}</p> : <section>
            <div className="at-states" role="group" aria-label={t('at_state')}>{['', ...STATES, 'late'].map(k => <button key={k} className="card" aria-pressed={only === k} onClick={() => setOnly(k)}><strong className="num">{k ? n(k) : people.length}</strong><span>{t(!k ? 'at_everyone' : k === 'late' ? 'at_late' : 'at_s_' + k)}</span></button>)}</div>
            {list.length ? <div className="table-wrap"><table className="at-team"><thead><tr><th>{t('at_person')}</th><th>{t('at_state')}</th><th>{t('at_arrived')}</th><th>{t('at_left')}</th></tr></thead>
              <tbody>{list.map(p => <tr key={p.id}><td><Link to={'/attendance/person/' + p.id}>{p.full_name}</Link>{p.job_title && <div className="muted small">{p.job_title}</div>}{p.note && <p className="pre small at-note" dir="auto">{t('at_note')}: {p.note}</p>}</td>
                <td><Tag kind={TONE[p.state]}>{t('at_s_' + p.state)}</Tag>{p.leave && <div className="small">{t('leave_type_' + p.leave.type)} <span className="muted">{t('at_until', { day: day(p.leave.until) })}</span></div>}{p.late !== null && <div className="small at-late">{lateText(t, p.late)}</div>}</td>
                <td className="num"><bdi dir="ltr">{p.arrived?.slice(11) ?? '—'}</bdi></td><td className="num"><bdi dir="ltr">{p.left?.slice(11) ?? '—'}</bdi>{!p.confirmed && <div title={t('at_unconfirmed_d')}><Tag kind="warn">{t('at_unconfirmed')}</Tag></div>}</td></tr>)}</tbody></table></div>
              : <p className="empty muted">{t('at_nobody_filter')}</p>}
          </section>}
        </div>
      );
    }}</Loaded>
  );
}

function Month() {
  const { t, lang } = useI18n(), { attempt } = useToast(), [params] = useSearchParams(), month = params.get('month') ?? '', [busy, setBusy] = useState(false);
  const state = useLoad(() => api.get('/attendance/team/month' + qs({ month })), [month]), [, picker] = useMonth(state.data?.month);
  const excel = async () => { setBusy(true); await attempt(() => download('/attendance/team/month.xlsx' + qs({ month: state.data.month, lang }), 'attendance.xlsx'), null); setBusy(false); };
  return (
    <Loaded state={state}>{({ people, month: m }) => (
      <>
        <div className="toolbar">{picker}<button className="btn push" disabled={busy || !people.length} onClick={excel}>{t('at_excel')}</button></div>
        {people.length ? <div className="table-wrap"><table className="at-sum"><thead><tr><th>{t('at_person')}</th><th>{t('at_t_present')}</th><th>{t('at_t_hours')}</th><th>{t('at_t_unconfirmed')}</th><th>{t('at_t_late')}</th><th>{t('at_t_absent')}</th><th>{t('at_t_leave')}</th></tr></thead>
          <tbody>{people.map(p => <tr key={p.id}><td><Link to={`/attendance/person/${p.id}?month=${m}`}>{p.full_name}</Link></td><td className="num">{p.present}</td><td><Hours n={p.minutes} /></td><td><Hours n={p.unconfirmed_minutes} /></td><td className="num">{p.late}</td><td className={'num' + (p.absent ? ' bad-text' : '')}>{p.absent}</td>
            <td>{TYPES.filter(k => p.leave[k]).map(k => <div key={k} className="nowrap">{t('leave_type_' + k)}: <bdi className="num">{p.leave[k]}</bdi></div>)}{!TYPES.some(k => p.leave[k]) && '—'}</td></tr>)}</tbody></table></div>
          : <p className="empty muted">{t('at_nobody')}</p>}
      </>
    )}</Loaded>
  );
}

function Person() {
  const { id } = useParams(), { t } = useI18n(), [params] = useSearchParams(), month = params.get('month') ?? '', [fix, setFix] = useState(null);
  const state = useLoad(() => api.get(`/attendance/team/people/${encodeURIComponent(id)}` + qs({ month })), [id, month]), [, picker] = useMonth(state.data?.month);
  return (
    <Loaded state={state}>{d => (
      <div className="at-page">
        <section><div className="group-head"><h2>{d.person.full_name}</h2>{picker}</div><Totals t={t} x={d.totals} />
          <DayTable days={d.days} today={d.today} act={x => x.day <= d.today && (d.person.followed || x.presences.length > 0) && <button className="btn small" aria-label={`${t('at_fix')}: ${x.day}`} onClick={() => setFix(x)}>{t('at_fix')}</button>} /></section>
        <section><h2>{t('lv_requests')}</h2><Balance b={d.balance} /><LeaveList items={d.requests} onDone={state.reload} /></section>
        {fix && <Fix person={d.person} d={fix} onClose={() => setFix(null)} onSaved={() => { setFix(null); state.reload(); }} />}
      </div>
    )}</Loaded>
  );
}
// Times of one day. A departure before the arrival is of the next day.
function Fix({ person, d, onClose, onSaved }) {
  const { t, day } = useI18n(), { show } = useToast(), time = p => ({ start: p?.start.slice(11) ?? '', end: p?.end?.slice(11) ?? '' });
  const [id, setId] = useState(d.presences[0]?.id ?? ''), [f, set] = useState({ ...time(d.presences[0]), reason: '' }), on = k => v => set({ ...f, [k]: v }), [remove, setRemove] = useState(false);
  const old = d.presences.find(p => p.id === id), next = f.end && f.start && f.end < f.start;
  const after = () => { const x = new Date(d.day + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
  const save = async () => {
    const url = id ? '/attendance/team/presences/' + id : `/attendance/team/people/${person.id}/presences`;
    if (remove) await api.post(url + '/remove', { reason: f.reason });
    else await (id ? api.patch : api.post)(url, { start: `${d.day}T${f.start}`, end: f.end ? `${next ? after() : d.day}T${f.end}` : null, reason: f.reason });
    show(t('saved')); onSaved();
  };
  return (
    <Dialog title={t('at_fix_of', { day: day(d.day) })} onClose={onClose}>
      <p>{person.full_name}</p>{d.note && <p className="notice pre" dir="auto">{t('at_note')}: {d.note}</p>}
      <Form onCancel={onClose} onSubmit={save}>
        {d.presences.length > 0 && <Select label={t('at_fix_what')} value={id} onChange={v => { const p = d.presences.find(x => x.id === Number(v)); setId(p?.id ?? ''); setRemove(false); set({ ...f, ...time(p) }); }} options={[...d.presences.map(p => [p.id, `${p.start.slice(11)} – ${p.end?.slice(11) ?? t('at_now')}`]), ...(person.followed ? [['', t('at_fix_new')]] : [])]} />}
        <fieldset className="plain" disabled={remove}><div className="two-col tight"><Input label={t('at_arrived')} type="time" required value={f.start} onChange={on('start')} /><Input label={t('at_left')} type="time" required={!old || !!old.end} hint={old && !old.end ? t('at_fix_open') : undefined} value={f.end} onChange={on('end')} /></div>
          {next && <p className="muted small" role="status">{t('at_fix_next')}</p>}</fieldset>
        {old && <label className="check"><input type="checkbox" checked={remove} onChange={e => setRemove(e.target.checked)} />{t('at_fix_remove')}</label>}
        <Input label={t('at_fix_reason')} hint={t('at_fix_reason_d')} required maxLength={500} dir="auto" value={f.reason} onChange={on('reason')} />
      </Form>
    </Dialog>
  );
}

// The leave of the team over a month: a row for each person, a bar for each leave.
function Plan() {
  const { t, day } = useI18n(), [params] = useSearchParams(), month = params.get('month') ?? '', state = useLoad(() => api.get('/attendance/team/leave' + qs({ month })), [month]), [, picker] = useMonth(state.data?.month);
  return (
    <Loaded state={state}>{({ days, today, people }) => {
      const at = d => Number(d.slice(8)), from = d => (d < days[0] ? 1 : at(d)), to = d => (d > days.at(-1) ? days.length : at(d));
      return (
        <>
          <div className="toolbar">{picker}</div>
          {!people.length ? <p className="empty muted">{t('at_nobody')}</p> : <>
            <p className="muted small">{people.some(p => p.leave.length) ? t('at_plan_d') : t('at_no_leave')}</p>
            <div className="at-plan" tabIndex={0} role="region" aria-label={t('at_leave_plan')} style={{ '--days': days.length }}>
              <div className="at-plan-row at-plan-head"><span />{days.map(d => <span key={d} className={'num' + (d === today ? ' now' : '')} style={{ gridColumn: at(d) + 1 }}>{at(d)}</span>)}</div>
              {people.map(p => <div key={p.id} className="at-plan-row"><Link to={`/attendance/person/${p.id}${qs({ month })}`}>{p.full_name}</Link>
                {p.off.map(d => <i key={d} style={{ gridColumn: at(d) + 1 }} />)}
                {p.leave.map(l => { const words = `${t('leave_type_' + l.type)} (${t('lv_s_' + l.status)}): ${day(l.first_day)} – ${day(l.last_day)}`; return <span key={l.id} role="img" title={words} aria-label={words} className={`at-bar ${l.status}`} style={{ gridColumn: `${from(l.first_day) + 1} / ${to(l.last_day) + 2}` }}>{t('leave_type_' + l.type)}</span>; })}</div>)}
            </div>
            <ul className="at-plan-list">{people.flatMap(p => p.leave.map(l => ({ ...l, name: p.full_name }))).sort((a, b) => a.first_day.localeCompare(b.first_day)).map(l => <li key={l.id}><strong>{l.name}</strong> · {t('leave_type_' + l.type)} · <Days from={l.first_day} to={l.last_day} /> {l.status === 'asked' && <Tag kind="warn">{t('lv_s_asked')}</Tag>}</li>)}</ul></>}
        </>
      );
    }}</Loaded>
  );
}
