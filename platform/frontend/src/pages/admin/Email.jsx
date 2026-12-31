import { useState } from 'react';
import { Check, Dialog, Form, Input, Loaded, Select, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { useSession } from '../../lib/session.jsx';
import '../../styles/admin-email.css';

export const hourText = h => `${String(h).padStart(2, '0')}:00`;
const PORTS = { starttls: 587, tls: 465, none: 25 };
const SECURE = ['host', 'port', 'security', 'username', 'smtp_password', 'from_address', 'base_url'];       // as on the server: with the password of the administrator

export default function Email() {
  const { t } = useI18n(), state = useLoad(() => api.get('/email'), []);
  return (
    <>
      <div className="head"><h1>{t('adm_email')}</h1>{state.data && <Tag kind={state.data.settings.enabled ? 'good' : ''}>{t(state.data.settings.enabled ? 'on' : 'off')}</Tag>}</div>
      <p className="muted">{t('em_intro')}</p>
      <Loaded state={state}>{d => <>
        {d.settings.enabled && d.state.failing && <p className="notice bad" role="alert">{t('em_failing')} {t('err_' + d.state.last_error)}</p>}
        <Settings key={JSON.stringify(d.settings)} saved={d.settings} without={d.users.without} onSaved={state.reload} />
        {d.settings.host && d.settings.from_address && d.settings.base_url && <Try onDone={state.reload} />}
        <Log rows={d.log} />
      </>}</Loaded>
    </>
  );
}

function Settings({ saved, without, onSaved }) {
  const { t } = useI18n(), { show } = useToast(), [ask, setAsk] = useState(null);
  const { has_password, ...rest } = saved, start = { ...rest, base_url: rest.base_url || location.origin, smtp_password: '' };
  const [f, set] = useState(start), on = k => v => set({ ...f, [k]: v });
  const same = !['host', 'port', 'security', 'username'].some(k => String(f[k]) !== String(saved[k])), keeps = has_password && same;
  const changes = () => {
    const now = { ...f, port: Number(f.port), digest_hour: Number(f.digest_hour) };
    if (f.security === 'none') now.username = '';
    const out = Object.fromEntries(Object.entries(now).filter(([k, v]) => (k === 'smtp_password' ? v !== '' : v !== saved[k])));
    if (!now.username) delete out.smtp_password;
    return out;
  };
  const save = async (c, proof = {}) => { await api.patch('/email', { ...c, ...proof }); show(t('saved')); onSaved(); };
  return (
    <section className="card narrow em-form">
      <Form onSubmit={async () => {
        const c = changes();
        if (!Object.keys(c).length) return show(t('saved'));
        if (Object.keys(c).some(k => SECURE.includes(k))) setAsk(c); else await save(c);
      }}>
        <Check label={t('em_enabled')} value={f.enabled} onChange={on('enabled')} />
        {f.enabled && without > 0 && <p className="muted small">{t('em_without', { n: without })}</p>}
        <h2>{t('em_server')}</h2>
        <Input label={t('field_host')} hint={t('em_host_d')} dir="ltr" autoCapitalize="none" spellCheck={false} required={f.enabled} value={f.host} onChange={on('host')} />
        <div className="two-col tight">
          <Select label={t('field_security')} value={f.security} onChange={v => set({ ...f, security: v, port: Object.values(PORTS).includes(Number(f.port)) ? PORTS[v] : f.port })} options={['starttls', 'tls', 'none'].map(s => [s, t('em_s_' + s)])} />
          <Input label={t('field_port')} type="number" inputMode="numeric" dir="ltr" min={1} max={65535} required value={f.port} onChange={on('port')} />
        </div>
        {f.security === 'none' ? <p className="notice">{t('em_none_d')}</p> : <div className="two-col tight">
          <Input label={t('username')} dir="ltr" autoCapitalize="none" autoComplete="off" spellCheck={false} value={f.username} onChange={on('username')} />
          <Input label={t('field_smtp_password')} hint={t(keeps ? 'em_pw_kept' : 'em_pw_d')} type="password" dir="ltr" autoComplete="new-password" required={!!f.username && !keeps} disabled={!f.username} value={f.smtp_password} onChange={on('smtp_password')} />
        </div>}
        <h2>{t('em_messages')}</h2>
        <Input label={t('field_from_address')} hint={t('em_from_d')} type="email" dir="ltr" required={f.enabled} value={f.from_address} onChange={on('from_address')} />
        <Input label={t('field_base_url')} hint={t('em_url_d')} type="url" dir="ltr" required={f.enabled} value={f.base_url} onChange={on('base_url')} />
        <Select label={t('field_digest_hour')} value={f.digest_hour} onChange={on('digest_hour')} options={Array.from({ length: 24 }, (_, h) => [h, hourText(h)])} />
      </Form>
      {ask && <Proof onClose={() => setAsk(null)} onSubmit={async proof => { await save(ask, proof); setAsk(null); }} />}
    </section>
  );
}

function Proof({ onClose, onSubmit }) {
  const { t } = useI18n(), { user } = useSession(), [password, setPassword] = useState(''), [code, setCode] = useState('');
  return (
    <Dialog title={t('em_confirm')} onClose={onClose}>
      <p>{t('em_confirm_d')}</p>
      <Form submit={t('confirm')} onCancel={onClose} onSubmit={() => onSubmit({ current_password: password, ...(user.totp_enabled ? (code.includes('-') ? { recovery_code: code } : { code }) : {}) })}>
        <Input label={t('current_password')} type="password" autoComplete="current-password" dir="ltr" required value={password} onChange={setPassword} />
        {user.totp_enabled && <Input label={`${t('code')} / ${t('recovery_code')}`} dir="ltr" autoComplete="one-time-code" required value={code} onChange={setCode} />}
      </Form>
    </Dialog>
  );
}

function Try({ onDone }) {
  const { t } = useI18n(), { user } = useSession(), { show } = useToast(), [to, setTo] = useState(user.email ?? '');
  return (
    <section className="card narrow em-form"><h2>{t('em_test')}</h2><p className="muted">{t('em_test_d')}</p>
      <Form submit={t('em_test_send')} onSubmit={async () => { try { await api.post('/email/test', { to }); show(t('em_test_ok', { address: to })); } finally { onDone(); } }}>
        <Input label={t('em_to')} type="email" dir="ltr" required value={to} onChange={setTo} />
      </Form></section>
  );
}

function Log({ rows }) {
  const { t, time } = useI18n();
  return (
    <section className="block"><h2>{t('em_log')}</h2>
      {rows.length ? <div className="table-wrap"><table>
        <thead><tr><th>{t('em_when')}</th><th>{t('em_to')}</th><th>{t('em_kind')}</th><th>{t('em_result')}</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}><td className="nowrap">{time(r.at)}</td><td>{r.name && <div>{r.name}</div>}<bdi className="muted small">{r.address}</bdi></td><td>{t('em_k_' + r.kind)}</td>
          <td><Tag kind={r.error ? 'bad' : 'good'}>{t(r.error ? 'em_not_sent' : 'em_sent')}</Tag>{r.error && <div className="muted small">{t('err_' + r.error)}</div>}</td></tr>)}</tbody>
      </table></div> : <p className="muted">{t('em_log_empty')}</p>}
      <p className="muted small">{t('em_log_d')}</p></section>
  );
}
