import { Link } from 'react-router-dom';
import { Loaded, Tag, useLoad } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import '../../styles/admin-system.css';

const KIND = { good: 'good', attention: 'warn', unknown: '', info: 'info' };

export default function System() {
  const { t, time } = useI18n(), state = useLoad(() => api.get('/system'), []);
  return (
    <>
      <div className="head"><h1>{t('adm_system')}</h1><button className="btn" disabled={state.loading} onClick={state.reload}>{t('sys_refresh')}</button></div>
      <Loaded state={state}>{d => {
        const n = s => Object.values(d.items).filter(i => i.state === s).length, bad = n('attention'), open = n('unknown');
        return <>
          <p className={'notice' + (bad ? '' : ' good')} role="status">{bad ? t('sys_n_attention', { n: bad }) : t('sys_all_good')}{open > 0 && <> {bad > 0 && '· '}{t('sys_n_unknown', { n: open })}</>}</p>
          <p className="muted small">{t('sys_checked', { time: time(d.checked_at) })}</p>
          <div className="sys-items">{Object.entries(d.items).map(([k, i]) => <Item key={k} name={k} item={i} limits={d.limits} />)}</div>
        </>;
      }}</Loaded>
    </>
  );
}

const LIMIT = { postgres: 'postgres', disk: 'free_disk_pct', memory: 'free_memory_pct', backups: 'backup_hours', offsite: 'backup_hours' };
function Item({ name, item, limits }) {
  const { t } = useI18n(), Body = BODY[name];
  return (
    <section className="card">
      <div className="row between"><h2>{t('sys_' + name)}</h2><Tag kind={KIND[item.state]}>{t('sys_' + item.state)}</Tag></div>
      {item.code && <p>{t('sys_c_' + item.code, { installed: item.installed })}</p>}
      {Body && item.code !== 'read_failed' && <Body {...item} />}
      <p className="muted small sys-rule">{t(`sys_${name}_rule`, { n: limits[LIMIT[name]] })}</p>
    </section>
  );
}

const Facts = ({ rows }) => <dl className="sys-facts">{rows.filter(Boolean).map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
export const Bytes = ({ n }) => {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(n, 1)) / 10)), v = n / 1024 ** i;
  return <bdi className="num" dir="ltr">{v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} {['B', 'KB', 'MB', 'GB', 'TB'][i]}</bdi>;
};
const Version = ({ version }) => <p className="fig"><bdi>{version}</bdi></p>;
const Space = ({ free_bytes, total_bytes, free_pct, service_bytes }) => {
  const { t } = useI18n();
  return <Facts rows={[[t('sys_free'), <><Bytes n={free_bytes} /> (<bdi className="num">{free_pct}%</bdi>)</>], [t('sys_total'), <Bytes n={total_bytes} />], service_bytes && [t('sys_used_by_service'), <Bytes n={service_bytes} />]]} />;
};
const BODY = {
  platform: Version, node: Version, postgres: Version, disk: Space, memory: Space,
  service: function Service({ started_at, uptime_seconds: s }) {
    const { t, time } = useI18n(), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24;
    return <Facts rows={[[t('sys_started'), time(started_at)], [t('sys_uptime'), [d && t('sys_d', { n: d }), h && t('sys_h', { n: h }), !d && t('sys_m', { n: Math.floor(s / 60) % 60 })].filter(Boolean).join(' ')]]} />;
  },
  migrations: function Migrations({ applied, pending }) {
    const { t, time } = useI18n(), last = applied.at(-1);
    return <><Facts rows={[[t('sys_applied'), applied.length], last && [t('sys_last_applied'), <bdi>{last.version}</bdi>], pending.length > 0 && [t('sys_pending'), <bdi>{pending.join(', ')}</bdi>]]} />
      <details><summary>{t('sys_show_all')}</summary><ul className="small">{applied.map(a => <li key={a.version}><bdi>{a.version}</bdi> <span className="muted">{time(a.applied_at)}</span></li>)}</ul></details></>;
  },
  database: function Database({ size_bytes, tables }) {
    const { t } = useI18n();
    return <><Facts rows={[[t('sys_size'), <Bytes n={size_bytes} />]]} /><h3 className="small">{t('sys_tables')}</h3><Facts rows={tables.map(x => [<bdi>{x.name}</bdi>, <Bytes n={x.size_bytes} />])} /></>;
  },
  counts: function Counts(c) {
    const { t } = useI18n();
    return <Facts rows={['active_users', 'projects', 'live_tasks'].map(k => [t('sys_' + k), <span className="num">{c[k]}</span>])} />;
  },
  hourly: function Hourly(h) {
    const { t, time } = useI18n(), when = d => (d ? time(d) : t('sys_none_yet'));
    return <Facts rows={[[t('sys_last_run'), when(h.last_run_at)], [t('sys_last_ok'), when(h.last_ok_at)],
      h.outcome && [t('sys_result'), <>{t('sys_outcome_' + h.outcome)}{h.outcome === 'ok' && <div className="muted small">{t('sys_hourly_result', h)}</div>}</>]]} />;
  },
  email: function Email({ last_ok_at, last_error_at, last_error }) {
    const { t, time } = useI18n();
    return <Facts rows={[[t('em_last_ok'), last_ok_at ? time(last_ok_at) : t('sys_none_yet')], last_error_at && [t('em_last_error'), <>{time(last_error_at)}<div className="muted small">{t('err_' + last_error)}</div></>]]} />;
  },
  backups: function Backups({ last_at, size_bytes, downloaded_at }) {
    const { t, time } = useI18n();
    return <>{last_at && <Facts rows={[[t('sys_last_backup'), time(last_at)], [t('sys_size'), <Bytes n={size_bytes} />], [t('sys_downloaded'), downloaded_at ? time(downloaded_at) : t('sys_none_yet')]]} />}<p><Link to="/admin/backups">{t('adm_backups')}</Link></p></>;
  },
  offsite: function Offsite({ last_copy_at, copy_error, copy_error_at }) {
    const { t, time } = useI18n();
    return last_copy_at || copy_error ? <Facts rows={[[t('of_last'), last_copy_at ? time(last_copy_at) : t('sys_none_yet')], copy_error && [t('of_last_error'), <>{time(copy_error_at)}<div className="muted small">{t('err_' + copy_error)}</div></>]]} /> : null;
  },
};
