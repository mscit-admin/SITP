import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAway } from '../components/Away.jsx';
import { calendarsOf, EDGES, useGanttDrag, width as widthOf } from '../components/ganttDrag.js';
import ItemForm from '../components/ItemForm.jsx';
import { PendingMark } from '../components/Requests.jsx';
import { Priority, taskUrl, TypeTag } from '../components/TaskBits.jsx';
import { Filter, Loaded, Pct, Schedule, Waiting, useLoad } from '../components/ui.jsx';
import { useWeek } from '../components/WorkingDays.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import { withCurrent } from './Tasks.jsx';

const ZOOM = { day: 26, week: 9, month: 3 };             // pixels per day
const ROW = 34, HEAD = 46, PATH = 'pmp.gantt.critical';
const KEYS = { move: '\u2066Alt + ←/→\u2069', end: '\u2066Alt + Shift + ←/→\u2069', save: 'Enter', cancel: 'Esc', undo: '\u2066Ctrl + Z\u2069' };
const num = d => Date.parse(d + 'T00:00:00Z') / 86_400_000;
const iso = n => new Date(n * 86_400_000).toISOString().slice(0, 10);

export default function Gantt({ p }) {
  const { t } = useI18n();
  const state = useLoad(() => api.get(p.url + '/plan'), [p.url]);
  return <Loaded state={state}>{d => (d.tasks.some(x => x.planned_due) || d.milestones.length ? <Chart p={p} d={d} reload={state.reload} /> : <p className="empty muted">{t('gantt_empty')}</p>)}</Loaded>;
}

// Time runs with the reading direction: positions use the inline-start side, and the arrows are mirrored in Arabic.
function Chart({ p, d, reload }) {
  const { t, nm, day, shortDay, lang } = useI18n(), { user } = useSession(), away = useAway(p);
  const span = useMemo(() => {
    const all = [d.today, ...d.tasks.flatMap(x => (x.planned_due ? [x.planned_start ?? x.planned_due, x.planned_due] : [])), ...d.milestones.map(m => m.due_date)].map(num);
    return [all.reduce((a, b) => Math.min(a, b)), all.reduce((a, b) => Math.max(a, b))];
  }, [d]);
  const [zoom, setZoom] = useState(() => (span[1] - span[0] > 200 ? 'month' : span[1] - span[0] > 45 ? 'week' : 'day'));
  const [who, setWho] = useState(''), [tip, setTip] = useState(null), [form, setForm] = useState(null);
  const [path, setPath] = useState(() => { try { return localStorage.getItem(PATH) === '1'; } catch { return false; } });
  const flip = () => { setPath(!path); try { localStorage.setItem(PATH, path ? '' : '1'); } catch { /* private mode */ } };
  const cp = d.critical_path, onPath = t(cp.links ? 'cp_on' : 'cp_decides');
  const slackOf = z => (path && z.path ? (z.path.critical ? onPath : t('cp_slack', { n: z.path.slack })) : null);
  const week = useWeek(), offOf = z => (d.people_off[z.assignee_id] ? t('wd_tip', { name: z.assignee_name, days: week(d.people_off[z.assignee_id]) }) : null);
  const box = useRef(null), when = useRef(null), say = useRef(null), hint = useId();
  const px = ZOOM[zoom], from = span[0] - 7, days = span[1] - from + 15, x = n => (n - from) * px, width = days * px;
  const edit = p.can('structure.edit') && p.editable;
  const drag = useGanttDrag({ p, d, px, box, label: when, say, reload }), stones = p.can('time.set') && p.editable;
  const members = useLoad(() => (edit ? api.get(p.url + '/members') : Promise.resolve({ members: [] })), [p.url, edit]);
  const people = (members.data?.members ?? []).filter(m => m.is_active && ['manager', 'member'].includes(m.role)).map(m => [m.user_id, m.full_name]);
  const groups = p.groups.filter(g => !g.archived_at), components = groups.flatMap(g => g.components.filter(c => !c.archived_at).map(c => [c.id, `${nm(g)} › ${nm(c)}`]));

  const rows = useMemo(() => {
    const tasks = Map.groupBy(d.tasks.filter(z => z.planned_due && (!who || (who === 'none' ? !z.assignee_id : z.assignee_id === (who === 'me' ? user.id : Number(who))))), z => z.component_id);
    return [...(d.milestones.length ? [{ key: 'm', head: t('milestones') }, ...d.milestones.map(m => ({ key: 'm' + m.id, milestone: m }))] : []),
      ...components.flatMap(([id, name]) => (tasks.has(id) ? [{ key: 'c' + id, head: name }, ...tasks.get(id).map(task => ({ key: task.id, task }))] : []))];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, who, lang, p.groups]);
  const at = new Map(rows.map((r, i) => [r.task?.id, i]));
  const start = z => num(z.planned_start ?? z.planned_due);
  const months = [], off = [], shared = useMemo(() => calendarsOf(d)(), [d]);
  for (let n = from; n < from + days; n++) {
    const s = iso(n);
    if (n === from || s.endsWith('-01')) months.push(n);
    if (zoom !== 'month' && !shared.isWorking(s)) off.push(n);
  }
  const by = new Map(d.tasks.map(z => [z.id, z])), conflicts = d.dependencies.filter(c => c.conflict);
  const undated = d.tasks.filter(z => !z.planned_due).length;
  const tall = Math.max(rows.length, Math.min(rows.length, 6) + 6) * ROW;      // room for the tip under each of the first rows
  const goToday = () => { const el = box.current; el.scrollLeft = (lang === 'ar' ? -1 : 1) * Math.max(0, x(num(d.today)) - 120); };
  // after the frame: the page direction changes with the language, later than this effect
  useEffect(() => { const id = requestAnimationFrame(goToday); return () => cancelAnimationFrame(id); }, [zoom, lang]);   // eslint-disable-line react-hooks/exhaustive-deps

  // out of the end of the first bar, down or up between the rows, into the start of the second
  const arrow = c => {
    const hot = path && c.critical, end = hot ? 5 : 1;       // before the ring around the bar
    const a = by.get(c.depends_on_id), b = by.get(c.task_id), i = at.get(a.id), j = at.get(b.id);
    if (i === undefined || j === undefined) return null;
    const x1 = x(num(a.planned_due) + 1), x2 = x(start(b)), y1 = i * ROW + ROW / 2, y2 = j * ROW + ROW / 2, mid = y2 > y1 ? y2 - ROW / 2 : y2 + ROW / 2;
    const line = x2 >= x1 + 14 ? `M${x1},${y1}H${x2 - 8}V${y2}H${x2 - end}` : `M${x1},${y1}h6V${mid}H${x2 - 8}V${y2}H${x2 - end}`;
    return <path key={`${c.task_id}-${c.depends_on_id}`} className={'dep' + (c.conflict ? ' conflict' : '') + (hot ? ' critical' : '')} d={line} markerEnd={`url(#${c.conflict ? 'tip-bad' : hot ? 'tip-critical' : 'tip'})`} />;
  };
  const label = z => `${nm(z, 'title')}, ${z.planned_start ? day(z.planned_start) + ' – ' : ''}${day(z.planned_due)}, ${z.percent}%, ${t('s_' + z.schedule.state)}${slackOf(z) ? `, ${slackOf(z)}` : ''}${offOf(z) ? `, ${offOf(z)}` : ''}`;
  return (
    <>
      <div className="toolbar">
        <div className="seg" role="group" aria-label={t('zoom')}>{Object.keys(ZOOM).map(z => <button key={z} className="btn" aria-pressed={zoom === z} onClick={() => setZoom(z)}>{t('zoom_' + z)}</button>)}</div>
        <button className="btn" onClick={goToday}>{t('go_today')}</button>
        <div className="seg"><button className="btn" aria-pressed={path} onClick={flip}>{t('cp')}</button></div>
        {edit && <div className="seg"><button className="btn" aria-pressed={drag.followers} title={t('gd_followers_hint')} onClick={drag.flip}>{t('gd_followers')}</button></div>}
        <Filter label={t('assignee')} value={who} onChange={setWho} options={[['me', t('mine')], ['none', t('unassigned')], ...new Map(d.tasks.filter(z => z.assignee_id).map(z => [z.assignee_id, z.assignee_name]))]} />
        <ul className="legend push"><li><i className="g done" />{t('s_done')}</li><li><i className="g" />{t('s_on_track')}</li><li><i className="g at_risk" />{t('s_at_risk')}</li><li><i className="g overdue" />{t('s_overdue')}</li>{path && cp.end && <li><i className="g critical" />{onPath}</li>}</ul>
      </div>
      {path && <p className="g-path">{cp.end ? <><strong>{t('cp_end', { day: day(cp.end) })}</strong> {cp.links ? t('cp_n', { n: cp.critical }) : <>{t('cp_alone', { n: cp.critical })} {t('cp_link')}</>}</> : t('cp_none')}{cp.undated > 0 && <> {t('cp_undated', { n: cp.undated })}</>}</p>}
      {conflicts.length > 0 && <details className="notice block"><summary>{t('conflicts_n', { n: conflicts.length })}</summary><ul>{conflicts.slice(0, 50).map(c => <li key={`${c.task_id}-${c.depends_on_id}`}>{t('conflict_line', { task: nm(by.get(c.task_id), 'title'), before: nm(by.get(c.depends_on_id), 'title') })}</li>)}</ul></details>}
      <div className={'gantt' + (path && cp.end ? ' path' : '')} ref={box} tabIndex={0} aria-label={t('gantt')} style={{ '--row': ROW + 'px', '--head': HEAD + 'px' }}>
        <div className="g-names" style={{ minBlockSize: HEAD + tall }}><div className="g-head" />{rows.map(r => <div key={r.key} className={'g-name' + (r.head ? ' h' : r.task?.path?.critical ? ' critical' : '')} title={r.head ?? nm(r.milestone ?? r.task, r.task ? 'title' : 'name')}>{r.head ?? (r.task ? <Link className="t-title plain" to={taskUrl(p.project.id, r.task.number)}>{nm(r.task, 'title')}</Link> : nm(r.milestone))}</div>)}</div>
        <div className="g-time" style={{ inlineSize: width }}>
          <div className="g-head">{months.map((n, i) => ((months[i + 1] ?? from + days) - n) * px > 60 && <span key={n} className="g-month" style={{ insetInlineStart: x(n) }}>{shortDay(iso(n), true)}</span>)}
            {zoom !== 'month' && Array.from({ length: days }, (_, i) => from + i).filter(n => zoom === 'day' || new Date(n * 86_400_000).getUTCDay() === 0).map(n => <span key={n} className="g-day num" style={{ insetInlineStart: x(n), inlineSize: zoom === 'day' ? px : px * 7 }}>{Number(iso(n).slice(8))}</span>)}</div>
          <div className="g-body" style={{ blockSize: tall }}>
            {off.map(n => <i key={n} className="g-off" style={{ insetInlineStart: x(n), inlineSize: px }} />)}
            {months.map(n => <i key={'m' + n} className="g-line" style={{ insetInlineStart: x(n) }} />)}
            {rows.map((r, i) => r.head && <i key={r.key} className="g-band" style={{ insetBlockStart: i * ROW }} />)}
            <i className="g-today" style={{ insetInlineStart: x(num(d.today)) + px / 2 }} />
            <svg width={width} height={rows.length * ROW} aria-hidden="true" style={lang === 'ar' ? { transform: 'scaleX(-1)' } : undefined}>
              <defs>{['tip', 'tip-bad', 'tip-critical'].map(id => <marker key={id} id={id} viewBox="0 0 6 6" refX="5" refY="3" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path className={id} d="M0,0L6,3L0,6z" /></marker>)}</defs>
              {d.dependencies.toSorted((a, b) => a.critical - b.critical).map(arrow)}</svg>
            {rows.map((r, i) => {
              if (r.head) return null;
              const z = r.task ?? r.milestone, over = { onPointerEnter: () => setTip(r.key), onPointerLeave: () => setTip(null), onFocus: () => setTip(r.key), onBlur: () => setTip(null) };
              if (r.milestone) {
                const can = stones && !z.done_date, Stone = can ? 'button' : 'span';
                return <Stone key={r.key} {...(can ? { ...drag.props(z, true), 'aria-describedby': hint } : { role: 'img', tabIndex: 0 })} aria-label={`${nm(z)}, ${day(z.due_date)}`} className={`g-stone ${z.schedule.state}${can ? ' can' : ''}`} style={{ insetInlineStart: x(num(z.due_date)) + px / 2 - 8, insetBlockStart: i * ROW + ROW / 2 - 8 }} {...over} />;
              }
              const can = edit && z.percent < 100, w = widthOf(z.planned_start ?? z.planned_due, z.planned_due, px);
              return <button key={r.key} data-task={z.id} className={`g-bar ${z.schedule.state}${edit ? '' : ' fixed'}${can ? ' can' : ''}${z.path?.critical ? ' critical' : ''}`} aria-label={label(z)} onClick={() => edit && !drag.moved() && setForm(z)} {...over} {...(can ? { ...drag.props(z), 'aria-describedby': hint } : {})}
                style={{ insetInlineStart: x(start(z)), insetBlockStart: i * ROW + 8, inlineSize: w }}><i style={{ inlineSize: z.percent + '%' }} />{can && z.planned_start && w >= EDGES && <><b className="g-edge" /><b className="g-edge end" /></>}</button>;
            })}
            {rows.map((r, i) => {
              if (r.key !== tip) return null;
              const z = r.task ?? r.milestone, up = i > rows.length - 7 && i > 5;
              return <div key="tip" className="g-tip" style={{ insetInlineStart: Math.min(Math.max(0, x(r.task ? start(z) : num(z.due_date))), Math.max(0, width - 270)), ...(up ? { insetBlockEnd: (rows.length - i) * ROW } : { insetBlockStart: (i + 1) * ROW }) }}>
                <strong>{nm(z, r.task ? 'title' : 'name')}</strong>
                {r.task && <span className="t-meta"><bdi className="code" dir="ltr">{p.project.code}-{z.number}</bdi><TypeTag value={z.type} /><Priority value={z.priority} /></span>}
                {r.task ? <><span><Pct value={z.percent} /> · <bdi>{z.assignee_name ?? t('unassigned')}</bdi></span><span className="muted">{z.planned_start ? day(z.planned_start) : t('no_start')} – {day(z.planned_due)}</span>{offOf(z) && <span className="muted">{offOf(z)}</span>}{slackOf(z) && <span>{slackOf(z)}</span>}{path && z.path?.end && z.path.end !== z.planned_due && <span className="muted">{t('cp_task_end', { day: day(z.path.end) })}</span>}{z.percent < 100 && away.during(z.assignee_id, z.planned_start, z.planned_due).map(a => <span key={a.first_day} className="at-late">{t('aw_task', { from: day(a.first_day), to: day(a.last_day) })}</span>)}</> : <span className="muted">{day(z.due_date)}</span>}
                <span><Schedule s={z.schedule} milestone={!r.task} /> {r.task && <Waiting n={z.waiting} />}</span>{r.task && <PendingMark p={p} items={z.pending} />}</div>;
            })}
          </div>
        </div>
      </div>
      <div className="g-when" ref={when} aria-hidden="true" hidden><strong /><span /></div>
      <div className="g-say" ref={say} role="status" />
      {(edit || stones) && <p className="muted small g-note">{edit && t('gd_mouse')} <span id={hint} className="g-keys">{t('gd_keys', KEYS)}</span></p>}
      {undated > 0 && <p className="muted small g-note"><Link to={`/projects/${p.id}/tasks?schedule=no_date`}>{t('gantt_undated', { n: undated })}</Link></p>}
      {form && <ItemForm p={p} level="task" item={form} parents={components} people={withCurrent(people, form)} onClose={() => setForm(null)} onSaved={async () => { setForm(null); await Promise.all([reload(), p.reload()]); }} />}
    </>
  );
}
