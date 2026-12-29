import { useState } from 'react';
import { Loaded, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api, qs } from '../../lib/api.js';

export function AuditList({ url, showProject = false }) {
  const { t, nm, time, field, lang, weekday } = useI18n(), { attempt } = useToast();
  const first = useLoad(() => api.get(url), [url]);
  const [extra, setExtra] = useState({ rows: [], more: null });
  const value = (names, k, v) => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return t(v ? 'yes' : 'no');
    if (names[k]?.[v]) return nm(names[k][v]);
    if (k === 'weekend') return v.map(weekday).join(lang === 'ar' ? '، ' : ', ') || '—';
    if (k === 'status') return t('status_' + v);
    if (k === 'role') return t('role_' + v);
    if (k === 'test_status') return t('test_' + v);
    if (k === 'review_status') return t('review_' + v);
    if (typeof v === 'object') return Object.values(v).join('، ') || '—';
    return String(v);
  };
  return (
    <Loaded state={first}>{d => {
      const rows = [...d.rows, ...extra.rows], more = extra.more ?? d.more;
      const names = Object.fromEntries(Object.keys(d.names).map(k => [k, { ...d.names[k], ...extra.names?.[k] }]));
      if (!rows.length) return <p className="empty muted">{t('no_audit')}</p>;
      return (
        <>
          <div className="table-wrap"><table>
            <thead><tr><th>{t('when')}</th><th>{t('who')}</th>{showProject && <th>{t('project')}</th>}<th>{t('what')}</th><th>{t('change')}</th></tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.seq}><td className="nowrap">{time(r.ts)}</td><td><bdi>{r.username}</bdi></td>{showProject && <td><bdi>{r.project_code ?? '—'}</bdi></td>}
                <td>{t('act_' + r.action)} {t('ent_' + r.entity)} <strong><bdi>{r.label}</bdi></strong></td>
                <td className="small">{Object.keys({ ...r.old_value, ...r.new_value }).map(k => (
                  <div key={k}><span className="muted">{field(k)}:</span> {r.old_value && <bdi>{value(names, k, r.old_value[k])}</bdi>}{r.old_value && r.new_value && (lang === 'ar' ? ' ← ' : ' → ')}{r.new_value && <bdi>{value(names, k, r.new_value[k])}</bdi>}</div>
                ))}</td></tr>
            ))}</tbody>
          </table></div>
          {more && <div className="pager"><button className="btn" onClick={async () => {
            const n = await attempt(() => api.get(url + qs({ before: rows.at(-1).seq })), null);
            if (n) setExtra({ rows: [...extra.rows, ...n.rows], more: n.more,
              names: Object.fromEntries(Object.keys(n.names).map(k => [k, { ...extra.names?.[k], ...n.names[k] }])) });
          }}>{t('more')}</button></div>}
        </>
      );
    }}</Loaded>
  );
}

export default function AuditPage() {
  const { t } = useI18n(), { attempt } = useToast();
  const [result, setResult] = useState(null);
  return (
    <>
      <div className="head"><h1>{t('audit')}</h1><button className="btn" onClick={async () => setResult(await attempt(() => api.get('/audit/verify'), null))}>{t('verify_logs')}</button></div>
      {result && <p className={'notice' + (result.ok ? ' good' : ' bad')} role="status">{result.ok ? t('logs_ok', { n: result.tables.reduce((a, x) => a + x.rows, 0) }) : t('logs_broken')}</p>}
      <AuditList url="/audit" showProject />
    </>
  );
}
