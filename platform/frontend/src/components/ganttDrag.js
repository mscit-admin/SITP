import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
// the same code as on the server: what is shown while dragging is what is saved
import { moveBy, shiftTasks, stampOf } from '../../../backend/src/services/shift.js';
import { addDays, daysBetween, makeCalendar } from '../../../backend/src/services/workdays.js';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useToast } from './ui.jsx';

const FOLLOW = 'pmp.gantt.followers';
const HOLD = 400, PAUSE = 1500;                          // ms: a press that starts a drag by touch; the keyboard at rest
export const width = (start, due, px) => Math.max((daysBetween(start, due) + 1) * px - 2, 6);
// The calendar of each task of a plan: of its assignee, where their days off differ, or of the project
export function calendarsOf(d) {
  const base = makeCalendar(d), people = new Map(Object.entries(d.people_off).map(([id, weekend]) => [Number(id), makeCalendar({ ...d, weekend })]));
  return task => people.get(task?.assignee_id) ?? base;
}
export const EDGES = 18;                                 // px: a narrower bar is only moved
const startOf = z => z.planned_start ?? z.planned_due;

// Dates of tasks and milestones, changed on the chart with the mouse, by touch or with the keyboard. React draws the chart
// before and after; in between only the styles of the bars that move are written here, so it stays smooth with many rows.
// box, label, say: refs of the scrolling chart, of the floating dates, and of what screen readers hear.
export function useGanttDrag({ p, d, px, box, label, say, reload }) {
  const { t, day, lang, errText } = useI18n(), { show: toast } = useToast(), dir = lang === 'ar' ? -1 : 1;
  const [followers, setFollowers] = useState(() => { try { return localStorage.getItem(FOLLOW) !== '0'; } catch { return true; } });
  const flip = () => { setFollowers(!followers); try { localStorage.setItem(FOLLOW, followers ? '0' : '1'); } catch { /* private mode */ } };
  // each task in its own calendar; a milestone in that of the project
  const calOf = useMemo(() => calendarsOf(d), [d]), by = useMemo(() => new Map(d.tasks.map(z => [z.id, z])), [d]);
  // now: the change in the making { el, item, stone, edge, to, list, ... }; drawn: the bars that are not where React put them
  const now = useRef(null), drawn = useRef(new Set()), busy = useRef(false), still = useRef(false), last = useRef(null);

  const clear = () => {
    for (const el of drawn.current) { el.style.translate = ''; el.style.minInlineSize = ''; el.style.maxInlineSize = ''; delete el.dataset.pushed; delete el.dataset.held; }
    drawn.current.clear();
    if (label.current) label.current.hidden = true;
    if (box.current) delete box.current.dataset.drag;
  };
  const stop = () => { const s = now.current; now.current = null; clearTimeout(s?.timer); cancelAnimationFrame(s?.frame); s?.off?.abort(); clear(); };
  const cancel = () => { if (now.current.pointer) swallow(); stop(); say.current.textContent = t('gd_cancelled'); };
  // new data, another scale or direction: what was drawn by hand no longer fits
  useLayoutEffect(() => { if (now.current?.pointer && now.current.on) swallow(); stop(); }, [d, px, lang]);      // eslint-disable-line react-hooks/exhaustive-deps

  // a click ends the press of a drag too, but must not open the form then
  const swallow = (released = false) => {
    still.current = true;
    const end = () => setTimeout(() => { still.current = false; }, 50);
    if (released) end(); else for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, end, { once: true });
  };

  // ---- drawing ----
  const place = (el, from, start, due, mark) => {
    el.style.translate = `${dir * daysBetween(from, start) * px}px`;
    if (due) el.style.minInlineSize = el.style.maxInlineSize = width(start, due, px) + 'px';
    el.dataset[mark] = '';
    drawn.current.add(el);
  };
  const draw = s => {
    const { item, to } = s;
    box.current.dataset.drag = '';
    if (s.stone) { s.list = to.planned_due === item.due_date ? [] : [to]; place(s.el, item.due_date, to.planned_due, null, 'held'); }
    else {
      s.followers = followers;
      s.list = shiftTasks(d, calOf, item.id, to, followers);
      const moving = new Map(s.list.map(x => [x.id, x]));
      for (const el of drawn.current) if (el !== s.el && !moving.has(Number(el.dataset.task))) { el.style.translate = ''; el.style.minInlineSize = ''; el.style.maxInlineSize = ''; delete el.dataset.pushed; drawn.current.delete(el); }
      place(s.el, startOf(item), startOf(to), to.planned_due, 'held');
      s.bars ??= new Map([...box.current.querySelectorAll('[data-task]')].map(el => [Number(el.dataset.task), el]));
      // a task without a due date, or of another assignee than the chosen one, moves too but has no bar
      for (const x of s.list.slice(1)) if (s.bars.has(x.id)) place(s.bars.get(x.id), startOf(by.get(x.id)), startOf(x), x.planned_due, 'pushed');
    }
    const dates = (to.planned_start ? day(to.planned_start) + ' – ' : '') + day(to.planned_due), n = s.list.length - 1;
    const more = n > 0 ? t('gd_pushed', { n }) : '';
    label.current.firstChild.textContent = dates; label.current.lastChild.textContent = more;
    label.current.hidden = false;
    if (!s.pointer) say.current.textContent = more ? `${dates}. ${more}` : dates;
  };
  // above the bar at the pointer, or at the middle of the bar; inside the window
  const float = s => {
    const el = label.current, bar = s.el.getBoundingClientRect(), x = s.pointer ? s.x : (bar.left + bar.right) / 2, above = bar.top - el.offsetHeight - 8;
    el.style.left = Math.max(8, Math.min(document.documentElement.clientWidth - el.offsetWidth - 8, x - el.offsetWidth / 2)) + 'px';
    el.style.top = (above > 8 ? above : bar.bottom + 8) + 'px';
  };

  // ---- saving ----
  const again = () => { const { p: q, reload: r } = latest.current; return Promise.all([r(), q.reload()]); };
  const settle = async fn => {
    busy.current = true;
    box.current?.setAttribute('aria-busy', 'true');
    let fresh = true;
    try { await fn(); } catch (e) { toast(errText(e), true); fresh = e.status >= 400 && e.status < 500; }
    if (fresh) await again(); else clear();                 // without an answer the chart stays, with the dates it had
    box.current?.removeAttribute('aria-busy');
    busy.current = false;
  };
  const asked = r => toast(t('gd_asked', { n: r.pending }));
  const undo = () => {
    const back = last.current;
    if (!back || busy.current) return;
    last.current = null;
    settle(async () => { const r = await back(); if (r?.pending) asked(r); else toast(t('gd_undone')); });
  };
  const save = s => {
    clearTimeout(s.timer); cancelAnimationFrame(s.frame); s.off?.abort();
    now.current = null;
    if (!s.list.length) return clear();
    if (label.current) label.current.hidden = true;
    const { item, to } = s, { url } = p, done = (text, back) => { last.current = back; toast(text, false, { label: t('gd_undo'), run: () => { if (last.current === back) undo(); } }); };
    last.current = null;
    return settle(async () => {
      if (s.stone) {
        await api.patch(`${url}/milestones/${item.id}`, { due_date: to.planned_due });
        // milestones have no version: look first whether it is still where it was put
        return done(t('gd_stone_done'), async () => {
          if ((await api.get(url + '/plan')).milestones.find(m => m.id === item.id)?.due_date !== to.planned_due) throw Object.assign(new Error(), { code: 'undo_changed', status: 409 });
          return api.patch(`${url}/milestones/${item.id}`, { due_date: item.due_date });
        });
      }
      const r = await api.post(url + '/tasks/shift', { task_id: item.id, version: item.version, ...(to.planned_start ? { planned_start: to.planned_start } : {}), planned_due: to.planned_due, followers: s.followers, stamp: stampOf(s.list) });
      if ('pending' in r) asked(r); else done(t('gd_done', { n: r.changed }), () => api.post(url + '/tasks/shift/undo', { tasks: r.undo }));
    });
  };
  const latest = useRef({});
  latest.current = { p, reload, save };
  // leaving the page within the pause of the keyboard keeps the change
  useEffect(() => () => { const s = now.current; if (s && !s.pointer) { now.current = null; clearTimeout(s.timer); if (s.list.length) latest.current.save(s); } else stop(); }, []);      // eslint-disable-line react-hooks/exhaustive-deps

  // ---- mouse, pen and touch ----
  const at = s => s.x + box.current.scrollLeft;            // the scroll position falls with the pointer in both directions
  const follow = s => {
    const n = Math.round(dir * (at(s) - s.from) / px);
    if (n !== s.n) {
      const z = s.item;
      s.n = n;
      if (s.stone) s.to = { planned_due: addDays(z.due_date, n) };
      else if (s.edge === 'start') { const v = addDays(z.planned_start, n); s.to = { planned_start: v < z.planned_due ? v : z.planned_due, planned_due: z.planned_due }; }
      else if (s.edge === 'due') { const v = addDays(z.planned_due, n); s.to = { planned_start: z.planned_start, planned_due: v > z.planned_start ? v : z.planned_start }; }
      else s.to = moveBy(z, n, calOf(z));
      draw(s);
    }
    float(s);
  };
  // near an edge of the chart it scrolls on by itself, faster the nearer, once the pointer went that way
  const scroll = s => {
    const r = box.current.getBoundingClientRect(), names = box.current.firstChild.offsetWidth, [a, b] = dir > 0 ? [r.left + names, r.right] : [r.left, r.right - names];
    const zone = Math.min(48, (b - a) / 5), v = s.x < a + zone ? s.x - a - zone : s.x > b - zone ? s.x - b + zone : 0;
    s.held = v * (s.x - s.x0) > 0 ? (s.held ?? 0) + 1 : 0;       // frames; it starts slowly, as a short drag may begin near an edge
    if (s.held) box.current.scrollLeft += Math.sign(v) * Math.round(Math.min(1, Math.abs(v) / zone) * Math.min(1, s.held / 40) * 12);
    follow(s);
    s.frame = requestAnimationFrame(() => scroll(s));
  };
  const begin = s => {
    s.on = true;
    try { s.el.setPointerCapture(s.id); } catch { /* released meanwhile */ }
    scroll(s);
  };
  const down = (e, item, stone) => {
    if (e.button || !e.isPrimary || busy.current) return;
    if (now.current) { swallow(); if (!now.current.pointer) save(now.current); return; }
    const el = e.currentTarget, r = el.getBoundingClientRect(), touch = e.pointerType === 'touch', in_ = dir > 0 ? e.clientX - r.left : r.right - e.clientX, zone = Math.min(touch ? 16 : 8, r.width / 3);
    const edge = stone || !item.planned_start || r.width < EDGES ? null : in_ < zone ? 'start' : in_ > r.width - zone ? 'due' : null;
    const s = { el, item, stone, edge, id: e.pointerId, pointer: true, x: e.clientX, x0: e.clientX, y0: e.clientY, off: new AbortController(), list: [] };
    s.from = at(s);
    now.current = s;
    if (touch) s.timer = setTimeout(() => begin(s), HOLD);
    const on = (type, fn, o) => window.addEventListener(type, fn, { signal: s.off.signal, ...o }), mine = fn => x => { if (x.pointerId === s.id) fn(x); };
    on('pointermove', mine(x => {
      s.x = x.clientX;
      if (s.on) return follow(s);
      const far = Math.hypot(s.x - s.x0, x.clientY - s.y0);
      if (touch ? far > 10 : far > 3) { if (touch) stop(); else begin(s); }            // moved before the press was long enough: that is scrolling
    }));
    on('pointerup', mine(() => { if (!s.on) return stop(); swallow(true); save(s); }));
    on('pointercancel', mine(() => stop()));
    on('blur', () => { if (s.on) cancel(); else stop(); });
    on('keydown', x => { if (s.on && x.key === 'Escape') { x.preventDefault(); x.stopPropagation(); cancel(); } }, { capture: true });
  };
  // the browser would scroll with the finger that drags; only a listener that is there before the touch can forbid it
  useEffect(() => {
    const el = box.current, hold = e => { if (now.current?.on) e.preventDefault(); };
    el.addEventListener('touchmove', hold, { passive: false });
    return () => el.removeEventListener('touchmove', hold);
  }, [box]);

  // ---- keyboard: Alt and an arrow moves, with Shift it changes the end; the arrow points where the bar goes ----
  const keys = (e, item, stone) => {
    const s = now.current, mine = s && !s.pointer && s.el === e.currentTarget;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey && !e.altKey && !s && last.current) { e.preventDefault(); return undo(); }
    if (mine && e.key === 'Enter') { e.preventDefault(); return save(s); }
    if (mine && e.key === 'Escape') { e.preventDefault(); return cancel(); }
    if (!e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();                                  // the browser would go back a page
    if (busy.current || s?.pointer) return;
    if (s && !mine) return save(s);
    const k = s ?? (now.current = { el: e.currentTarget, item, stone, to: stone ? { planned_due: item.due_date } : { planned_start: item.planned_start, planned_due: item.planned_due } });
    const cal = calOf(item), step = (e.key === 'ArrowRight' ? 1 : -1) * dir, to = k.to, from = startOf(to);
    if (stone) k.to = { planned_due: addDays(to.planned_due, step) };
    else if (e.shiftKey) { const v = addDays(to.planned_due, step); k.to = { ...to, planned_due: to.planned_start && v < to.planned_start ? to.planned_start : v }; }
    // over the days off, which would send it back to where it was
    else k.to = moveBy(to, daysBetween(from, step > 0 ? cal.after(from, 1) : cal.lastWorkingDay(addDays(from, -1))), cal);
    draw(k);
    k.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    float(k);
    clearTimeout(k.timer);
    k.timer = setTimeout(() => latest.current.save(k), PAUSE);
  };
  return {
    followers, flip, moved: () => still.current || busy.current,
    props: (item, stone = false) => ({ onPointerDown: e => down(e, item, stone), onKeyDown: e => keys(e, item, stone), onContextMenu: e => { if (now.current) e.preventDefault(); } }),
  };
}
