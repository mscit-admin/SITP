import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bar, Confirm, Dialog, Filter, Form, Input, Loaded, Pct, Schedule, Waiting, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

const STAGES = ['todo', 'doing', 'review', 'done'];
const STEP = 30;                                         // cards shown per column before "show more"

// Drag a card with the mouse, or use its "move to" list (touch and keyboard).
export default function Board({ p }) {
  const { t, nm, day, errText } = useI18n(), { show } = useToast(), { user } = useSession();
  const [params, setParams] = useSearchParams();
  const get = k => params.get(k) ?? '', set = k => v => setParams(q => { const n = new URLSearchParams(q); v ? n.set(k, v) : n.delete(k); return n; }, { replace: true });
  const state = useLoad(() => api.get(p.url + '/plan'), [p.url]);
  const [drag, setDrag] = useState(null), [over, setOver] = useState(null), [shown, setShown] = useState({}), [ask, setAsk] = useState(null), [busy, setBusy] = useState(false);

  const mayMove = x => p.editable && p.can('task.progress') && (p.can('task.progress.any') || x.assignee_id === user.id) && (x.stage !== 'done' || p.can('task.approve'));
  const mayEnter = (x, to) => to !== x.stage && (to !== 'done' || p.can('task.approve'));
  const send = async (x, stage, percent) => {
    setBusy(true);
    try { await api.post(`${p.url}/tasks/${x.id}/move`, { stage, version: x.version, ...(percent ? { percent } : {}) }); show(t('saved')); setAsk(null); }
    catch (e) { show(errText(e), true); if (e.data?.error === 'changed_meanwhile') setAsk(null); }
    await Promise.all([state.reload(), p.reload()]);
    setBusy(false);
  };
  // moves that lose or need a figure are asked about first
  const move = (x, to) => {
    if (busy || !mayEnter(x, to)) return;
    if (to === 'todo' && x.percent > 0) setAsk({ x, to });
    else if (to === 'doing' && x.percent === 100) setAsk({ x, to, percent: '' });
    else send(x, to);
  };

  const people = d => [...new Map(d.tasks.filter(x => x.assignee_id).map(x => [x.assignee_id, x.assignee_name]))];
  const components = p.groups.filter(g => !g.archived_at).flatMap(g => g.components.filter(c => !c.archived_at).map(c => [c.id, `${nm(g)} › ${nm(c)}`]));
  const comp = new Map(p.groups.flatMap(g => g.components.map(c => [c.id, nm(c)])));
  const q = get('q').trim().toLowerCase(), who = get('assignee');
  const match = x => (!get('component') || x.component_id === Number(get('component'))) && (!q || (x.title_ar + ' ' + x.title_en).toLowerCase().includes(q)) &&
    (!who || (who === 'none' ? !x.assignee_id : x.assignee_id === (who === 'me' ? user.id : Number(who))));
  return (
    <Loaded state={state}>{d => {
      const tasks = d.tasks.filter(match).sort((a, b) => (a.planned_due ?? '9') < (b.planned_due ?? '9') ? -1 : (a.planned_due ?? '9') > (b.planned_due ?? '9') ? 1 : 0);
      return (
        <>
          <div className="toolbar">
            <input type="search" aria-label={t('search')} placeholder={t('search')} value={get('q')} onChange={e => set('q')(e.target.value)} />
            <Filter label={p.level('component')} value={get('component')} onChange={set('component')} options={components} />
            <Filter label={t('assignee')} value={who} onChange={set('assignee')} options={[['me', t('mine')], ['none', t('unassigned')], ...people(d)]} />
          </div>
          <div className="board">{STAGES.map(s => {
            const mine = tasks.filter(x => x.stage === s), limit = shown[s] ?? STEP, target = drag && mayEnter(drag, s);
            return (
              <section key={s} aria-label={t('stage_' + s)} className={'column' + (target ? ' target' : '') + (target && over === s ? ' over' : '')}
                onDragOver={e => { if (target) { e.preventDefault(); if (over !== s) setOver(s); } }}
                onDrop={e => { e.preventDefault(); const x = drag; setDrag(null); setOver(null); if (x) move(x, s); }}>
                <h2 className="row between">{t('stage_' + s)} <bdi className="num muted">{mine.length}</bdi></h2>
                <ul>{mine.slice(0, limit).map(x => {
                  const name = nm(x, 'title'), on = mayMove(x);
                  return (
                    <li key={x.id} className={'tcard' + (on ? ' can' : '') + (drag?.id === x.id ? ' dim' : '')} draggable={on}
                      onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(x.id)); setDrag(x); }} onDragEnd={() => { setDrag(null); setOver(null); }}>
                      <strong>{name}</strong><span className="muted small">{comp.get(x.component_id)}</span>
                      <span className="row between small"><span>{x.assignee_name ?? <span className="muted">{t('unassigned')}</span>}</span><Pct value={x.percent} /></span>
                      <Bar value={x.percent} label={t('percent')} />
                      {(x.planned_due || x.waiting > 0) && <span className="row small">{x.planned_due && <>{day(x.planned_due)} {['overdue', 'at_risk'].includes(x.schedule.state) && <Schedule s={{ ...x.schedule, late: 0, remaining: null }} />}</>}<Waiting n={x.waiting} /></span>}
                      {on && <select aria-label={t('move_task', { name })} value="" disabled={busy} onChange={e => move(x, e.target.value)}><option value="">{t('move_to')}</option>
                        {STAGES.filter(to => mayEnter(x, to)).map(to => <option key={to} value={to}>{t('stage_' + to)}</option>)}</select>}
                    </li>
                  );
                })}</ul>
                {!mine.length && <p className="muted small">{t('empty_column')}</p>}
                {mine.length > limit && <button className="btn small" onClick={() => setShown({ ...shown, [s]: limit + STEP })}>{t('show_more_n', { n: mine.length - limit })}</button>}
              </section>
            );
          })}</div>
          {ask?.to === 'todo' && <Confirm title={t('to_todo_ask', { name: nm(ask.x, 'title') })} note={t('to_todo_note', { n: ask.x.percent })} action={t('move')} onClose={() => setAsk(null)} onConfirm={() => send(ask.x, 'todo')} />}
          {ask?.to === 'doing' && <Dialog title={t('reopen_title', { name: nm(ask.x, 'title') })} onClose={() => setAsk(null)}>
            <Form submit={t('move')} onCancel={() => setAsk(null)} onSubmit={() => send(ask.x, 'doing', Number(ask.percent))}>
              <Input label={t('reopen_text')} type="number" min={1} max={99} step={1} required value={ask.percent} onChange={v => setAsk({ ...ask, percent: v })} /></Form></Dialog>}
        </>
      );
    }}</Loaded>
  );
}
