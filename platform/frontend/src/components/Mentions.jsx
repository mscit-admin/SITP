import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import '../styles/watch.css';
import { Area } from './ui.jsx';

// Text of a note or message: "@username" of someone in `people` ({ username, full_name }) becomes the name, and a task
// number of the project (code + number, "ERP-125") a link. Everything else stays plain text.
export function MentionText({ text, people = [], code, projectId }) {
  const by = new Map(people.map(p => [p.username, p.full_name])), out = [];
  const re = /(?<![\p{L}\p{N}_@./-])(?:@([a-z0-9][a-z0-9._-]{1,49})|([A-Z0-9][A-Z0-9_-]*)-(\d{1,9})(?![\p{L}\p{N}_-]))/giu;
  let at = 0;
  for (const m of text.matchAll(re)) {
    let node = null, end = m.index + m[0].length;
    if (m[1]) {
      let n = m[1].toLowerCase();
      while (n.length > 1 && !by.has(n) && /[._-]$/.test(n)) n = n.slice(0, -1);
      if (by.has(n)) { end = m.index + 1 + n.length; node = <bdi key={m.index} className="mention" title={'@' + n}>@{by.get(n)}</bdi>; }
    } else if (code && projectId && m[2].toUpperCase() === code) node = <Link key={m.index} to={`/projects/${projectId}/task/${Number(m[3])}`}><bdi>{m[0].toUpperCase()}</bdi></Link>;
    if (!node) continue;
    out.push(text.slice(at, m.index), node);
    at = end;
  }
  return <>{out}{text.slice(at)}</>;
}

// Letters without their marks, and those often written for one another as one: "أحمد" is found by "احمد".
const flat = s => s.normalize('NFKD').replace(/[\p{M}\u0640]/gu, '').toLowerCase().replaceAll('ى', 'ي').replaceAll('ة', 'ه');

// What is being typed after "@" up to the caret → { start, query }, or null. The query may hold a second word ("@محمد عل").
function typing(before) {
  const m = /(?<![\p{L}\p{N}_@./-])@([\p{L}\p{M}\p{N}._-]{0,50}(?: [\p{L}\p{M}]{1,30})?)$/u.exec(before);
  return m && { start: m.index, query: m[1] };
}
// People whose username, or a word of whose name, begins with the query; then those whose username contains it.
function matching(people, query) {
  const q = flat(query);
  if (q.includes(' ') && people.some(p => p.username === q.split(' ')[0])) return [];          // that name is complete
  const rank = p => (p.username.startsWith(q) ? 0 : (' ' + flat(p.full_name)).includes(' ' + q) ? 1 : p.username.includes(q) ? 2 : 3);
  return people.map(p => [rank(p), p]).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).slice(0, 8).map(([, p]) => p);
}

// A text area that suggests people after "@". While the list is open it keeps the keys it uses (arrows, Enter, Tab, Escape);
// every other key, and all of them when it is closed, go to the caller's onKeyDown.
export function MentionArea({ people = [], value, onChange, ref, onKeyDown, onSelect, onBlur, ...p }) {
  const { t } = useI18n(), id = useId(), field = useRef(null), next = useRef(null);
  const [caret, setCaret] = useState(null), [closed, setClosed] = useState(null), [at, setAt] = useState(0);     // closed: the "@" whose list was closed with Escape
  const now = caret === null ? null : typing((value ?? '').slice(0, caret));
  const found = useMemo(() => (now && now.start !== closed ? matching(people, now.query) : []), [people, now?.start, now?.query, closed]);   // eslint-disable-line react-hooks/exhaustive-deps
  const open = found.length > 0, active = Math.min(at, found.length - 1);
  const attach = useCallback(el => { field.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el; }, [ref]);
  // after a choice the caret goes behind the name
  useLayoutEffect(() => {
    if (next.current === null) return;
    field.current?.focus(); field.current?.setSelectionRange(next.current, next.current);
    next.current = null;
  });

  const choose = who => {
    const text = value ?? '', rest = text.slice(caret), full = `${text.slice(0, now.start)}@${who.username}${rest.startsWith(' ') ? '' : ' '}${rest}`;
    setCaret(null);
    if (p.maxLength && full.length > p.maxLength) return;
    next.current = now.start + who.username.length + 2;
    onChange(full);
  };
  const keys = {
    ArrowDown: () => setAt((active + 1) % found.length), ArrowUp: () => setAt((active + found.length - 1) % found.length),
    Enter: () => choose(found[active]), Tab: () => choose(found[active]), Escape: () => setClosed(now.start),
  };
  const key = e => {
    // while a word is being composed the keys belong to the input method
    if (open && !e.nativeEvent.isComposing && e.keyCode !== 229 && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && Object.hasOwn(keys, e.key)) {
      e.preventDefault(); e.stopPropagation();                                                  // Escape would also close the dialog around it
      keys[e.key]();
    } else onKeyDown?.(e);
  };
  const type = v => {
    const c = field.current.selectionStart, w = typing(v.slice(0, c));
    if (!w || w.start !== closed) setClosed(null);
    setCaret(c); setAt(0);
    onChange(v);
  };
  return (
    <>
      <Area {...p} ref={attach} value={value} onChange={type} onKeyDown={key} onBlur={e => { setCaret(null); onBlur?.(e); }}
        onSelect={e => { if (caret !== null) setCaret(e.currentTarget.selectionStart === e.currentTarget.selectionEnd ? e.currentTarget.selectionStart : null); onSelect?.(e); }}
        aria-autocomplete="list" {...(open ? { role: 'combobox', 'aria-expanded': true, 'aria-haspopup': 'listbox', 'aria-controls': id, 'aria-activedescendant': `${id}-${active}` } : {})} />
      <span className="mn-live" role="status">{open && t('mn_found', { n: found.length })}</span>
      {open && <People id={id} field={field} found={found} active={active} onActive={setAt} onChoose={choose} />}
    </>
  );
}

// Under the field, or above it where there is more room. In the top layer, so a dialog does not cut it off.
function People({ id, field, found, active, onActive, onChoose }) {
  const { t } = useI18n(), list = useRef(null);
  const place = useCallback(() => {
    const el = list.current, f = field.current?.getBoundingClientRect(), view = window.visualViewport;
    if (!el || !f) return;
    const top = view?.offsetTop ?? 0, bottom = top + (view?.height ?? window.innerHeight), width = document.documentElement.clientWidth;
    el.style.maxBlockSize = 'none';
    const above = bottom - f.bottom < el.scrollHeight + 12 && f.top - top > bottom - f.bottom;
    const start = getComputedStyle(el).direction === 'rtl' ? width - f.right : f.left;
    Object.assign(el.style, { inlineSize: Math.min(f.width, 352) + 'px', insetInlineStart: Math.max(0, start) + 'px', maxBlockSize: Math.max(90, Math.min(288, (above ? f.top - top : bottom - f.bottom) - 10)) + 'px',
      insetBlockStart: above ? 'auto' : f.bottom + 4 + 'px', insetBlockEnd: above ? window.innerHeight - f.top + 4 + 'px' : 'auto' });
  }, [field]);
  useLayoutEffect(() => { list.current.showPopover?.(); }, []);
  useLayoutEffect(place, [place, found]);
  useEffect(() => {
    const on = e => { if (e.target !== list.current) place(); };
    window.addEventListener('scroll', on, true); window.addEventListener('resize', on); window.visualViewport?.addEventListener('resize', on);
    return () => { window.removeEventListener('scroll', on, true); window.removeEventListener('resize', on); window.visualViewport?.removeEventListener('resize', on); };
  }, [place]);
  useEffect(() => { list.current.children[active]?.scrollIntoView({ block: 'nearest' }); }, [active, found]);
  return (
    // the field keeps the focus, so its keys and the caret stay
    <ul ref={list} id={id} role="listbox" aria-label={t('mn_people')} className="mn-list" popover="manual" onMouseDown={e => e.preventDefault()}>
      {found.map((u, i) => <li key={u.username} id={`${id}-${i}`} role="option" aria-selected={i === active} onMouseMove={() => { if (i !== active) onActive(i); }} onClick={() => onChoose(u)}><bdi>{u.full_name}</bdi><bdi className="muted small" dir="ltr">@{u.username}</bdi></li>)}
    </ul>
  );
}
