import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useSearchParams } from 'react-router-dom';
import { Input, Loaded, Select, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api, qs } from '../../lib/api.js';
import '../../styles/admin-audit.css';

// The text of a code from the server; a code without a text is shown as it is.
const useWord = () => { const { t } = useI18n(); return (prefix, v) => { const s = t(prefix + v); return s === prefix + v ? v : s; }; };

// Rows newest first; "more" adds the page after the last row. Added pages belong to one address: a new filter drops them.
function usePages(url) {
  const { attempt } = useToast();
  const state = useLoad(() => api.get(url), [url]);
  const [added, setAdded] = useState(null);
  const extra = added?.url === url ? added : { rows: [], more: null, names: {} };
  const merge = (a = {}, b = {}) => Object.fromEntries(Object.keys({ ...a, ...b }).map(k => [k, { ...a[k], ...b[k] }]));
  const rows = [...(state.data?.rows ?? []), ...extra.rows];
  const more = async () => {
    const n = await attempt(() => api.get(url + (url.includes('?') ? '&' : '?') + 'before=' + rows.at(-1).seq), null);
    if (n) setAdded({ url, rows: [...extra.rows, ...n.rows], more: n.more, names: merge(extra.names, n.names) });
  };
  return { state, rows, names: merge(state.data?.names, extra.names), more: (extra.more ?? state.data?.more) && more };
}
function Pages({ pages, empty, children }) {
  const { t } = useI18n(), { state, rows, more } = pages;
  const [busy, setBusy] = useState(false);
  return <Loaded state={state}>{() => (rows.length ? (
    <div className="aud-list" aria-busy={state.loading}>
      <div className="table-wrap"><table>{children}</table></div>
      {more && <div className="pager"><button className="btn" disabled={busy || state.loading} onClick={async () => { setBusy(true); await more(); setBusy(false); }}>{t('more')}</button></div>}
    </div>
  ) : <p className="empty muted">{empty}</p>)}</Loaded>;
}

export function AuditList({ url, showProject = false, empty }) {
  const { t, nm, time, field, lang, weekday } = useI18n(), word = useWord(), pages = usePages(url), { rows, names } = pages;
  const value = (k, v) => {
    if (v === null && ['weekend', 'agreed_weekend'].includes(k)) return t(k === 'weekend' ? 'wd_audit_org' : 'wd_audit_project');
    if (v === null || v === undefined || v === '') return '—';
    if (['enabled', 'direct', 'chat_direct'].includes(k) && typeof v === 'boolean') return t(`word_${k === 'enabled' ? k : 'direct'}_${v}`);
    if (typeof v === 'boolean') return t(v ? 'yes' : 'no');
    if (names[k]?.[v]) return nm(names[k][v]);
    if (['weekend', 'agreed_weekend'].includes(k)) return v.map(weekday).join(lang === 'ar' ? '، ' : ', ') || t('wd_every');
    if (k === 'columns') return v.map(c => <bdi key={c.name_ar + c.name_en}>{nm(c)}</bdi>).flatMap((x, i) => (i ? [lang === 'ar' ? '، ' : ', ', x] : [x]));
    if (k === 'status') return t('status_' + v);
    if (k === 'role') return t('role_' + v);
    if (k === 'test_status') return t('test_' + v);
    if (k === 'schedule') return word('s_', v);           // the fields of a saved filter
    if (k === 'assignee' && ['me', 'none'].includes(v)) return t(v === 'me' ? 'mine' : 'unassigned');
    if (k === 'sort' && v === 'priority') return t('priority');
    if (k === 'review_status') return t('review_' + v);
    if (k === 'mfa_mode') return word('sec_mfa_', v);
    if (k === 'kind') return word('ann_', v);
    if (['priority', 'type'].includes(k)) return word(k + '_', v);
    if (['groups_by', 'chat_access', 'leave_type'].includes(k)) return word(k + '_', v);
    if (k === 'change_minutes' && v === 0) return t('minutes_0');
    if (k === 'members' && Array.isArray(v)) return v.map((n, i) => <span key={i}>{i > 0 && (lang === 'ar' ? '، ' : ', ')}<bdi>{n}</bdi></span>);
    if (k === 'label_color') return word('color_', v);
    if (typeof v === 'object') return Object.values(v).map(x => (x && typeof x === 'object' ? JSON.stringify(x) : x)).join('، ') || '—';
    return String(v);
  };
  // the filters of a recorded export
  const shown = (r, k, v) => (r.action === 'export' && ['action', 'entity', 'event'].includes(k) ? word({ action: 'act_', entity: 'ent_', event: 'ev_' }[k], v)
    : r.action === 'export' && v === 'none' ? t('no_project') : k === 'post' && v ? word(`post_${r.entity}_`, v) : value(k, v));
  const both = (r, k) => r.old_value && r.new_value && !(k === 'member' && r.old_value[k] === r.new_value[k]);        // the same name on both sides only says who
  return (
    <Pages pages={pages} empty={empty ?? t('no_audit')}>
      <thead><tr><th>{t('when')}</th><th>{t('who')}</th>{showProject && <th>{t('project')}</th>}<th>{t('what')}</th><th>{t('change')}</th></tr></thead>
      <tbody>{rows.map(r => (
        <tr key={r.seq}><td className="nowrap">{time(r.ts)}</td><td><bdi>{r.username}</bdi></td>{showProject && <td><bdi>{r.project_code ?? '—'}</bdi></td>}
          <td>{word('act_', r.action)} {word('ent_', r.entity)} <strong><bdi>{r.entity === 'settings' ? word('adm_', r.label) : r.label}</bdi></strong></td>
          <td className="small">{Object.keys({ ...r.old_value, ...r.new_value }).map(k => (
            <div key={k}><span className="muted">{field(k)}:</span> {r.old_value && (!r.new_value || both(r, k)) && <bdi>{shown(r, k, r.old_value[k])}</bdi>}{both(r, k) && (lang === 'ar' ? ' ← ' : ' → ')}{r.new_value && <bdi>{shown(r, k, r.new_value[k])}</bdi>}</div>
          ))}</td></tr>
      ))}</tbody>
    </Pages>
  );
}

// "Firefox 128 · Windows" from the user-agent text; what is not recognised is shown as sent.
const BROWSERS = [['Edge', /\bEdg(?:A|iOS)?\/(\d+)/], ['Opera', /\bOPR\/(\d+)/], ['Samsung Internet', /SamsungBrowser\/(\d+)/], ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/], ['Chrome', /(?:Chrome|CriOS)\/(\d+)/], ['Safari', /Version\/(\d+)[^ ]* .*Safari/]];
const SYSTEMS = [['Windows', /Windows/], ['Android', /Android/], ['iPhone', /iPhone/], ['iPad', /iPad/], ['macOS', /Macintosh/], ['ChromeOS', /CrOS/], ['Linux', /Linux/]];
function device(ua) {
  if (!ua) return '—';
  const b = BROWSERS.map(([n, re]) => [n, re.exec(ua)?.[1]]).find(x => x[1]), s = SYSTEMS.find(([, re]) => re.test(ua));
  return [b?.join(' '), s?.[0]].filter(Boolean).join(' · ') || ua.slice(0, 60);
}

function SignInList({ url }) {
  const { t, time, field } = useI18n(), word = useWord(), pages = usePages(url);
  const detail = d => {
    const { method, path, code, paused_until: until, ...rest } = d ?? {};
    if (code && code !== 'forbidden') rest.reason ??= code;                                    // e.g. the password has to be changed first
    return [path && ['path', <bdi key="p" dir="ltr">{method} {path}</bdi>], until && ['paused_until', time(until)],
      ...Object.entries(rest).filter(([, v]) => v !== null).map(([k, v]) => [k, <bdi key={k}>{k === 'reason' ? word('err_', v) : k === 'device' ? device(v) : typeof v === 'object' ? JSON.stringify(v) : String(v)}</bdi>])].filter(Boolean);
  };
  return (
    <Pages pages={pages} empty={t('no_match')}>
      <thead><tr><th>{t('when')}</th><th>{t('field_event')}</th><th>{t('field_success')}</th><th>{t('who')}</th><th>{t('field_address')}</th><th>{t('device')}</th><th>{t('details')}</th></tr></thead>
      <tbody>{pages.rows.map(r => (
        <tr key={r.seq}><td className="nowrap">{time(r.ts)}</td><td>{word('ev_', r.event)}</td><td><Tag kind={r.success ? 'good' : 'bad'}>{t(r.success ? 'succeeded' : 'failed')}</Tag></td>
          <td>{r.username ? <bdi>{r.username}</bdi> : <span className="muted" title={r.event.endsWith('unknown_user') ? t('unknown_account_hint') : undefined}>{t('unknown_account')}</span>}</td>
          <td className="nowrap"><bdi>{r.ip ?? '—'}</bdi></td><td><bdi title={r.user_agent ?? undefined}>{device(r.user_agent)}</bdi></td>
          <td className="small">{detail(r.detail).map(([k, v]) => <div key={k}><span className="muted">{field(k)}:</span> {v}</div>)}</td></tr>
      ))}</tbody>
    </Pages>
  );
}

// ---- filters: kept in the address, so a filtered list can be bookmarked and Back works ----
function useFilters(names) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(names.map(k => [k, params.get(k) ?? '']));
  const set = (k, v) => setParams(q => { const n = new URLSearchParams(q); v ? n.set(k, v) : n.delete(k); return n; }, { replace: ['q', 'address'].includes(k) });
  return { values, set, clear: () => setParams({}), any: names.some(k => values[k]), query: Object.values(values).some(Boolean) ? qs(values) : '' };
}
// A choice from the address that is no longer in the list stays visible.
const Choice = ({ label, value, onChange, options }) => {
  const { t } = useI18n(), known = !value || options.some(([v]) => String(v) === value);
  return <Select label={label} value={value} onChange={onChange} options={[['', t('all')], ...options, ...(known ? [] : [[value, value]])]} />;
};
// Applied shortly after typing stops; a date while its year is typed ("0002") is not a value yet.
function Typed({ value, onChange, ready = () => true, ...p }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => { if (draft === value || !ready(draft)) return; const id = setTimeout(() => onChange(draft), 400); return () => clearTimeout(id); }, [draft]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <Input value={draft} onChange={setDraft} {...p} />;
}
const Days = ({ f }) => {
  const { t } = useI18n(), ready = v => !v || v >= '2000';
  return ['from', 'to'].map(k => <Typed key={k} type="date" label={t('field_' + k)} min={k === 'to' && f.values.from ? f.values.from : '2000-01-01'} max="2099-12-31" ready={ready} value={f.values[k]} onChange={v => f.set(k, v)} />);
};
const userChoices = (o, lang) => o.users.map(u => [u.username, lang === 'ar' ? `${u.full_name} (\u2066${u.username}\u2069)` : `${u.full_name} (${u.username})`]);

// The server writes the file and its row in the log; the headers say whether every row fitted.
function Tools({ f, path, options }) {
  const { t, lang, errText } = useI18n(), { show } = useToast();
  const [busy, setBusy] = useState(false), [cut, setCut] = useState(null);
  useEffect(() => setCut(null), [f.query]);
  const save = async () => {
    setBusy(true); setCut(null);
    try {
      const res = await fetch('/api' + path + qs({ ...f.values, lang }), { credentials: 'same-origin' }).catch(() => { throw { code: 'network' }; });
      if (!res.ok) { const data = await res.json().catch(() => ({})); throw { code: data.error ?? 'http_' + res.status, data }; }
      const file = await res.blob().catch(() => { throw { code: 'network' }; });
      const n = Number(res.headers.get('x-export-rows')), total = Number(res.headers.get('x-export-total'));
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: /filename="([^"]+)"/.exec(res.headers.get('content-disposition'))?.[1] ?? 'audit.csv' });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      if (total > n) setCut({ n, total }); else show(t('export_done', { n }));
    } catch (e) { show(errText(e), true); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="aud-tools">
        <p className="muted small">{t('audit_zone', { zone: '\u2068' + options.time_zone + '\u2069' })} {t('export_hint', { n: options.export_limit })}</p>
        {f.any && <button className="btn" onClick={f.clear}>{t('clear_filters')}</button>}
        <button className="btn" disabled={busy} onClick={save}>{t(busy ? 'exporting' : 'export_csv')}</button>
      </div>
      {cut && <p className="notice" role="status">{t('export_cut', cut)}</p>}
    </>
  );
}

function Changes({ options: o }) {
  const { t, nm, lang } = useI18n(), word = useWord(), f = useFilters(['user', 'project', 'action', 'entity', 'from', 'to', 'q']);
  const pick = k => ({ value: f.values[k], onChange: v => f.set(k, v), label: t('field_' + k) });
  return (
    <>
      <div className="aud-filters">
        <Typed type="search" label={t('audit_search')} maxLength={200} value={f.values.q} onChange={v => f.set('q', v.trim())} />
        <Choice {...pick('user')} options={[...userChoices(o, lang), ['command line', t('command_line')]]} />
        <Choice {...pick('project')} options={[['none', t('no_project')], ...o.projects.map(p => [p.id, `${nm(p)} (${p.code})`])]} />
        <Choice {...pick('action')} options={o.actions.map(a => [a, word('act_', a)])} />
        <Choice {...pick('entity')} options={o.entities.map(e => [e, word('ent_', e)])} />
        <Days f={f} />
      </div>
      <Tools f={f} path="/audit/export" options={o} />
      <AuditList url={'/audit' + f.query} showProject empty={f.any ? t('no_match') : undefined} />
    </>
  );
}

function SignIns({ options: o }) {
  const { t, lang } = useI18n(), word = useWord(), f = useFilters(['user', 'event', 'success', 'address', 'from', 'to']);
  const pick = k => ({ value: f.values[k], onChange: v => f.set(k, v), label: t('field_' + k) });
  return (
    <>
      <div className="aud-filters">
        <Choice {...pick('user')} options={userChoices(o, lang)} />
        <Choice {...pick('event')} options={['any_failed_sign_in', ...o.events].map(e => [e, word('ev_', e)])} />
        <Choice {...pick('success')} options={[['1', t('succeeded')], ['0', t('failed')]]} />
        <Days f={f} />
        <Typed type="search" dir="ltr" label={t('field_address')} hint={t('address_hint')} maxLength={45} value={f.values.address} onChange={v => f.set('address', v.trim())} />
      </div>
      <Tools f={f} path="/audit/sign-ins/export" options={o} />
      <SignInList url={'/audit/sign-ins' + f.query} />
    </>
  );
}

function Integrity({ result }) {
  const { t } = useI18n(), title = x => t(x.table === 'audit_log' ? 'audit_changes' : 'audit_sign_ins');
  if (result.ok) return <p className="notice good" role="status">{t('logs_ok', { n: result.tables.reduce((a, x) => a + x.rows, 0) })}</p>;
  return (
    <div className="notice bad aud-breaks" role="alert"><p><strong>{t('logs_broken')}</strong></p>
      <ul>{result.tables.map(x => <li key={x.table}><strong>{title(x)}</strong> (<bdi>{x.table}</bdi>): {x.ok ? t('log_ok_n', { n: x.rows }) : <>{t('broken_n', { n: x.broken })}. {x.broken > x.breaks.length && t('broken_first', { n: x.breaks.length })}
        <ul>{x.breaks.map(b => <li key={b.seq + b.kind}>{t('brk_' + b.kind, b)}</li>)}</ul></>}</li>)}</ul></div>
  );
}

const FIGURES = [['changes', 'fig_changes', ''], ['sign_ins', 'fig_sign_ins', '/sign-ins', 'login'], ['failed', 'fig_failed', '/sign-ins', 'any_failed_sign_in'], ['denied', 'fig_denied', '/sign-ins', 'access_denied']];
export default function AuditPage() {
  const { t } = useI18n(), { attempt } = useToast();
  const [result, setResult] = useState(null), [busy, setBusy] = useState(false);
  const options = useLoad(() => api.get('/audit/options'), []), week = useLoad(() => api.get('/audit/summary'), []);
  const verify = async () => { setBusy(true); setResult(null); setResult(await attempt(() => api.get('/audit/verify'), null)); setBusy(false); };
  const page = El => <Loaded state={options}>{o => <El options={o} />}</Loaded>;
  return (
    <>
      <div className="head"><h1>{t('audit')}</h1><button className="btn" disabled={busy} onClick={verify}>{t(busy ? 'checking' : 'verify_logs')}</button></div>
      {result && <Integrity result={result} />}
      <h2>{t('audit_week')}</h2>
      <Loaded state={week}>{w => <ul className="aud-figures">{FIGURES.map(([k, label, to, event]) => <li key={k}><Link className="card" to={'/admin/audit' + to + qs({ from: w.from, event })}><span className="muted small">{t(label)}</span><strong className="num">{w[k]}</strong></Link></li>)}</ul>}</Loaded>
      <nav className="tabs" aria-label={t('audit')}><NavLink to="/admin/audit" end>{t('audit_changes')}</NavLink><NavLink to="/admin/audit/sign-ins">{t('audit_sign_ins')}</NavLink></nav>
      <Routes>
        <Route index element={page(Changes)} />
        <Route path="sign-ins" element={page(SignIns)} />
        <Route path="*" element={<Navigate to="/admin/audit" replace />} />
      </Routes>
    </>
  );
}
