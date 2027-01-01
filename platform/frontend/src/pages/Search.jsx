import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { enough, ICON, linkTo, Marked, placeOf, TYPES, useSearch } from '../components/Found.jsx';
import Icon from '../components/Icon.jsx';
import { Filter, Tag, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import '../styles/search.css';

// /search?q=&type= — results from everywhere. What is asked is in the address, so the way back leads to it again.
export default function Search() {
  const { t, errText } = useI18n(), [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim().slice(0, 100), type = TYPES.includes(params.get('type')) ? params.get('type') : '';
  const [text, setText] = useState(q), [again, setAgain] = useState(0), own = useRef(q);
  const { data, error, busy } = useSearch(q, type, { again });
  const go = (q, type, replace) => { own.current = q; setParams(Object.fromEntries(Object.entries({ q, type }).filter(([, v]) => v)), { replace }); };
  // the address changed by itself: the way back, or the quick search
  useEffect(() => { if (q !== own.current) { own.current = q; setText(q); } }, [q]);
  const typed = text.trim();
  useEffect(() => { if (typed === own.current) return; const id = setTimeout(() => go(typed, type, true), 350); return () => clearTimeout(id); }, [typed, type]);      // eslint-disable-line react-hooks/exhaustive-deps
  const shown = data ? TYPES.filter(k => data[k]?.rows.length || data[k]?.slow) : [];
  return (
    <div className="sr">
      <div className="head"><h1>{t('search')}</h1></div>
      <form className="toolbar" role="search" onSubmit={e => { e.preventDefault(); if (typed !== own.current) go(typed, type, true); else setAgain(n => n + 1); }}>
        <input type="search" className="sr-field" aria-label={t('sr_field')} placeholder={t('sr_field')} maxLength={100} dir="auto" autoFocus={!q} value={text} onChange={e => setText(e.target.value)} />
        <Filter label={t('sr_type')} value={type} onChange={v => go(typed, v, false)} options={TYPES.map(k => [k, t('sr_' + k)])} />
      </form>
      <p className="muted small" role="status">{!enough(q) ? t('sr_hint') : busy ? t('sr_busy') : data && !shown.length ? t('sr_none') : ''}</p>
      {error ? <div className="empty" role="alert"><p>{errText(error)}</p><button type="button" className="btn" onClick={() => setAgain(n => n + 1)}>{t('retry')}</button></div>
        : enough(q) && <div className={busy ? 'dim' : undefined} aria-busy={busy}>{shown.map(k => <Section key={k} type={k} first={data[k]} q={q} onAll={type ? null : () => { go(q, k, false); window.scrollTo(0, 0); }} />)}</div>}
    </div>
  );
}

// One type: a few of it, and the button for the rest; or, when only this one is asked for (no onAll), page after page.
function Section({ type, first, q, onAll }) {
  const { t } = useI18n(), { attempt } = useToast(), [more, setMore] = useState([]), [busy, setBusy] = useState(false);
  useEffect(() => setMore([]), [first]);
  const pages = [first, ...more], { next, slow } = pages.at(-1), now = useRef(first);
  now.current = first;
  const load = async () => {
    setBusy(true);
    const r = await attempt(() => api.get('/search' + qs({ q, type, before: next })), null);
    setBusy(false);
    // a page that ran out of time is asked for again by the same button
    if (r && now.current === first) setMore(m => [...m, r.results[type].slow ? { rows: [], next, slow: true } : r.results[type]]);
  };
  return (
    <section aria-label={t('sr_' + type)}>
      <h2><Icon name={ICON[type]} /> {t('sr_' + type)}</h2>
      <ul>{pages.flatMap(p => p.rows).map(x => <li key={x.id}><Row type={type} x={x} /></li>)}</ul>
      {slow && <p className="muted" role="status">{t('sr_slow')}</p>}
      {next && <button type="button" className="btn small" disabled={busy} aria-label={t('sr_more_of', { type: t('sr_' + type) })} onClick={onAll ?? load}>{t('sr_more')}</button>}
    </section>
  );
}

function Row({ type, x }) {
  const { t, nm, lang, time } = useI18n(), to = linkTo(type, x), key = x.number && `${x.project_code}-${x.number}`;
  // the match may be in the name of the other language
  const name = type === 'task' ? 'title' : 'name', other = ['project', 'task'].includes(type) && nm(x, name).length === 1 ? x[`${name}_${lang === 'ar' ? 'en' : 'ar'}`] : [];
  const head = type === 'project' || type === 'task' ? <Marked parts={nm(x, name)} /> : type === 'file' ? <Marked parts={x.name} /> : type === 'note' ? nm(x, 'task') : placeOf(t, x);
  return (
    <>
      <div className="sr-line">{(type === 'task' || type === 'note') && <bdi className="code" dir="ltr">{key}</bdi>}<Link to={to}><bdi>{head}</bdi></Link>
        {x.archived && <Tag>{t('archived')}</Tag>}{x.project_archived && <Tag>{t('sr_project_archived')}</Tag>}</div>
      {other.length > 1 && <p className="muted" dir="auto"><Marked parts={other} /></p>}
      {x.snippet && <p dir="auto"><Marked parts={x.snippet} /></p>}
      <div className="muted small">{[type === 'project' ? <bdi key="c" dir="ltr">{x.code}</bdi> : x.project_id && <bdi key="p">{nm(x, 'project')}</bdi>, type === 'file' && <bdi key="t">{t('sr_on_task', { key })}</bdi>, x.who && <bdi key="w">{x.who}</bdi>, x.at && <span key="a">{time(x.at)}</span>]
        .filter(Boolean).flatMap((e, i) => (i ? [' · ', e] : [e]))}</div>
    </>
  );
}
