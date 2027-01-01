import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import ColumnsForm from '../components/ColumnsForm.jsx';
import { PendingMark, savedText, WaitNote } from '../components/Requests.jsx';
import SavedFilters, { useSavedFilters } from '../components/SavedFilters.jsx';
import { Labels, MoreFilters, numberIn, Priority, priorityOptions, REVIEW, STATES, TaskKey, taskUrl, TEST, TypeTag, typeOptions } from '../components/TaskBits.jsx';
import { Bar, Confirm, Dialog, Filter, Form, Input, Loaded, Pct, Schedule, Waiting, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

const STEP = 30;                                         // cards shown per column before "show more"

// Drag a card with the mouse, or use its "move to" list (touch and keyboard).
export default function Board({ p }) {
  const { t } = useI18n(), saved = useSavedFilters(p, 'board');
  return saved.waiting ? <p className="empty muted">{t('loading')}</p> : <Cards p={p} saved={saved} />;
}

function Cards({ p, saved }) {
  const { t, nm, day, errText } = useI18n(), { show } = useToast(), { user } = useSession();
  const [params] = useSearchParams();
  const get = k => params.get(k) ?? '', set = k => v => saved.write(n => (v ? n.set(k, v) : n.delete(k)), { replace: true });
  const state = useLoad(() => api.get(p.url + '/plan'), [p.url]);
  const [drag, setDrag] = useState(null), [over, setOver] = useState(null), [shown, setShown] = useState({}), [ask, setAsk] = useState(null), [busy, setBusy] = useState(false), [columns, setColumns] = useState(false);

  const mayMove = x => p.editable && p.can('task.progress') && (p.can('task.progress.any') || x.assignee_id === user.id) && (x.stage !== 'done' || p.can('task.approve'));
  const mayEnter = (x, to) => to.key !== x.column && (to.stage !== 'done' || p.can('task.approve'));
  const send = async (x, to, percent) => {
    setBusy(true);
    try { const r = await api.post(`${p.url}/tasks/${x.id}/move`, { ...(to.id ? { column: to.id } : { stage: to.stage }), version: x.version, ...(percent ? { percent } : {}) }); show(savedText(t, r)); setAsk(null); }
    catch (e) { show(errText(e), true); if (['changed_meanwhile', 'column_not_found'].includes(e.data?.error)) setAsk(null); }
    await Promise.all([state.reload(), p.reload()]);
    setBusy(false);
  };
  // moves that lose or need a figure are asked about first
  const move = (x, to) => {
    if (busy || !mayEnter(x, to)) return;
    if (to.stage === 'todo' && x.percent > 0) setAsk({ x, to });
    else if (to.stage === 'doing' && x.stage !== 'doing' && x.percent === 100) setAsk({ x, to, percent: '' });
    else send(x, to);
  };

  const people = d => [...new Map(d.tasks.filter(x => x.assignee_id).map(x => [x.assignee_id, x.assignee_name]))];
  const components = p.groups.filter(g => !g.archived_at).flatMap(g => g.components.filter(c => !c.archived_at).map(c => [c.id, `${nm(g)} › ${nm(c)}`]));
  const comp = new Map(p.groups.flatMap(g => g.components.map(c => [c.id, nm(c)])));
  const labels = d => [...new Map(d.tasks.flatMap(x => x.labels.map(l => [l.id, l.name])))].sort((a, b) => a[1].localeCompare(b[1]));
  const q = get('q').trim().toLowerCase(), who = get('assignee'), number = numberIn(q, p.project.code);
  const match = x => (!get('component') || x.component_id === Number(get('component'))) && (!q || (x.title_ar + ' ' + x.title_en).toLowerCase().includes(q) || x.number === number) &&
    (!get('priority') || x.priority === get('priority')) && (!get('type') || x.type === get('type')) && (!get('label') || x.labels.some(l => l.id === Number(get('label')))) &&
    (!get('test') || x.test_status === get('test')) && (!get('review') || x.review_status === get('review')) &&
    (!get('schedule') || (get('schedule') === 'open' ? x.schedule.state !== 'done' : x.schedule.state === get('schedule'))) &&
    (!who || (who === 'none' ? !x.assignee_id : x.assignee_id === (who === 'me' ? user.id : Number(who))));
  return (
    <Loaded state={state}>{d => {
      const tasks = d.tasks.filter(match).sort((a, b) => (a.planned_due ?? '9') < (b.planned_due ?? '9') ? -1 : (a.planned_due ?? '9') > (b.planned_due ?? '9') ? 1 : 0);
      return (
        <>
          <div className="toolbar fields">
            <SavedFilters of={saved} />
            <input type="search" aria-label={t('search')} placeholder={t('search')} value={get('q')} onChange={e => set('q')(e.target.value)} />
            <Filter label={p.level('component')} value={get('component')} onChange={set('component')} options={components} />
            <Filter label={t('assignee')} value={who} onChange={set('assignee')} options={[['me', t('mine')], ['none', t('unassigned')], ...saved.choices('assignee', people(d))]} />
            <MoreFilters active={['priority', 'type', 'label', 'test', 'review', 'schedule'].filter(get).length} end={p.editable && p.can('project.manage') && <button className="btn push" onClick={() => setColumns(true)}>{t('edit_columns')}</button>}>
              <Filter label={t('priority')} value={get('priority')} onChange={set('priority')} options={priorityOptions(t)} />
              <Filter label={t('type')} value={get('type')} onChange={set('type')} options={typeOptions(t)} />
              <Filter label={t('label')} value={get('label')} onChange={set('label')} options={saved.choices('label', labels(d))} />
              <Filter label={t('test_status')} value={get('test')} onChange={set('test')} options={TEST.map(s => [s, t('test_' + s)])} />
              <Filter label={t('review_status')} value={get('review')} onChange={set('review')} options={REVIEW.map(s => [s, t('review_' + s)])} />
              <Filter label={t('schedule_state')} value={get('schedule')} onChange={set('schedule')} options={STATES.map(s => [s, t('s_' + s)])} />
            </MoreFilters>
          </div>
          <WaitNote p={p} />
          <div className="board" style={{ '--n': d.columns.length }}>{d.columns.map(c => {
            const s = c.key, mine = tasks.filter(x => x.column === s), limit = shown[s] ?? STEP, target = drag && mayEnter(drag, c);
            return (
              <section key={s} aria-label={nm(c)} className={'column' + (target ? ' target' : '') + (target && over === s ? ' over' : '')}
                onDragOver={e => { if (target) { e.preventDefault(); if (over !== s) setOver(s); } }}
                onDrop={e => { e.preventDefault(); const x = drag; setDrag(null); setOver(null); if (x) move(x, c); }}>
                <h2 className="row between"><span>{nm(c)}{nm(c) !== t('stage_' + c.stage) && <small className="muted block-line">{t('stage_' + c.stage)}</small>}</span> <bdi className="num muted">{mine.length}</bdi></h2>
                <ul>{mine.slice(0, limit).map(x => {
                  const name = nm(x, 'title'), on = mayMove(x);
                  return (
                    <li key={x.id} className={'tcard' + (on ? ' can' : '') + (drag?.id === x.id ? ' dim' : '')} draggable={on}
                      onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(x.id)); setDrag(x); }} onDragEnd={() => { setDrag(null); setOver(null); }}>
                      <span className="t-meta"><TaskKey code={p.project.code} number={x.number} projectId={p.project.id} /><TypeTag value={x.type} /><Priority value={x.priority} /></span>
                      <Link className="t-title" draggable={false} to={taskUrl(p.project.id, x.number)}>{name}</Link><Labels items={x.labels} /><span className="muted small">{comp.get(x.component_id)}</span>
                      <span className="row between small"><span>{x.assignee_name ?? <span className="muted">{t('unassigned')}</span>}</span><Pct value={x.percent} /></span>
                      <Bar value={x.percent} label={t('percent')} />
                      {(x.planned_due || x.waiting > 0) && <span className="row small">{x.planned_due && <>{day(x.planned_due)} {['overdue', 'at_risk'].includes(x.schedule.state) && <Schedule s={{ ...x.schedule, late: 0, remaining: null }} />}</>}<Waiting n={x.waiting} /></span>}
                      <PendingMark p={p} items={x.pending} />
                      {on && <select aria-label={t('move_task', { name })} value="" disabled={busy} onChange={e => move(x, d.columns.find(c => String(c.key) === e.target.value))}><option value="">{t('move_to')}</option>
                        {d.columns.filter(to => mayEnter(x, to)).map(to => <option key={to.key} value={to.key}>{nm(to)}</option>)}</select>}
                    </li>
                  );
                })}</ul>
                {!mine.length && <p className="muted small">{t('empty_column')}</p>}
                {mine.length > limit && <button className="btn small" onClick={() => setShown({ ...shown, [s]: limit + STEP })}>{t('show_more_n', { n: mine.length - limit })}</button>}
              </section>
            );
          })}</div>
          {ask?.to.stage === 'todo' && <Confirm title={t('to_todo_ask', { name: nm(ask.x, 'title') })} note={t('to_todo_note', { n: ask.x.percent })} action={t('move')} onClose={() => setAsk(null)} onConfirm={() => send(ask.x, ask.to)} />}
          {ask?.to.stage === 'doing' && <Dialog title={t('reopen_title', { name: nm(ask.x, 'title') })} onClose={() => setAsk(null)}>
            <Form submit={t('move')} onCancel={() => setAsk(null)} onSubmit={() => send(ask.x, ask.to, Number(ask.percent))}>
              <Input label={t('reopen_text')} type="number" min={1} max={99} step={1} required value={ask.percent} onChange={v => setAsk({ ...ask, percent: v })} /></Form></Dialog>}
          {columns && <ColumnsForm p={p} d={d} onClose={() => { setColumns(false); state.reload(); }} onSaved={async () => { setColumns(false); show(t('saved')); await state.reload(); }} />}
        </>
      );
    }}</Loaded>
  );
}
