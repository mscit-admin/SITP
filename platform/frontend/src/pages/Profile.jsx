import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Confirm, Dialog, Form, Input, Loaded, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import { hourText } from './admin/Email.jsx';
import { Device } from './admin/Sessions.jsx';
import { Enrol, RecoveryCodes } from './SignIn.jsx';

export function ChangePassword({ onDone }) {
  const { t } = useI18n(), { user } = useSession();
  const [f, set] = useState({ current: '', next: '', again: '' });
  const [mismatch, setMismatch] = useState(false);
  return (
    <Form submit={t('change_password')} onSubmit={async () => {
      setMismatch(f.next !== f.again);
      if (f.next !== f.again) return;
      await api.post('/auth/change-password', { current_password: f.current, new_password: f.next });
      set({ current: '', next: '', again: '' });
      await onDone();
    }}>
      <Input label={t('current_password')} type="password" autoComplete="current-password" dir="ltr" required value={f.current} onChange={v => set({ ...f, current: v })} />
      <Input label={t('new_password')} hint={t('password_rules', { min: user.password_min })} type="password" autoComplete="new-password" dir="ltr" required value={f.next} onChange={v => set({ ...f, next: v })} />
      <Input label={t('repeat_password')} type="password" autoComplete="new-password" dir="ltr" required value={f.again} onChange={v => set({ ...f, again: v })} />
      {mismatch && <p className="form-error" role="alert">{t('password_mismatch')}</p>}
    </Form>
  );
}

export default function Profile() {
  const { t } = useI18n();
  const { user, refresh } = useSession(), { show } = useToast();
  const [dialog, setDialog] = useState(null);         // enable | disable | codes
  const close = () => { setDialog(null); refresh(); };
  return (
    <>
      <div className="head"><h1>{t('profile')}</h1></div>
      <p className="muted">{user.full_name} · <bdi>{user.username}</bdi>{user.email && <> · <bdi>{user.email}</bdi></>}</p>
      <div className="two-col">
        <section className="card"><h2>{t('change_password')}</h2><ChangePassword onDone={() => show(t('password_changed'))} /></section>
        <section className="card">
          <h2>{t('two_factor')} <Tag kind={user.totp_enabled ? 'good' : ''}>{t(user.totp_enabled ? 'on' : 'off')}</Tag></h2>
          {user.mfa_required && <p className="muted">{t('required_by_policy')}</p>}
          {user.totp_enabled ? (
            <><p>{t('codes_left', { n: user.recovery_codes_left })}</p>
              <div className="row"><button className="btn" onClick={() => setDialog('codes')}>{t('renew_codes')}</button>
                {!user.mfa_required && <button className="btn" onClick={() => setDialog('disable')}>{t('disable_2fa')}</button>}</div></>
          ) : <button className="btn primary" onClick={() => setDialog('enable')}>{t('enable_2fa')}</button>}
        </section>
      </div>
      <ByEmail />
      <MySessions />
      {dialog && <TwoFactorDialog kind={dialog} onClose={close} />}
    </>
  );
}

// What of the notifications also comes by email: soon, once a day or not. Shown while the platform sends email.
const GROUPS = ['assigned', 'mention', 'dates', 'follow'], CHOICES = ['now', 'daily', 'off'];
function ByEmail() {
  const { t } = useI18n(), { attempt } = useToast(), { hash } = useLocation(), ref = useRef(null);
  const state = useLoad(() => api.get('/me/email'), []), d = state.data;
  useEffect(() => { if (d?.enabled && hash === '#email') ref.current?.scrollIntoView(); }, [d?.enabled, hash]);
  if (!d?.enabled) return null;
  const set = async (g, v) => { await attempt(() => api.patch('/me/email', { [g]: v })); state.reload(); };
  return (
    <section className="card ses-card" id="email" ref={ref}>
      <h2>{t('em_mine')}</h2>
      {d.address ? <><p className="muted">{t('em_mine_d', { address: d.address })}</p>
        <ul className="em-groups">{GROUPS.map(g => <li key={g}><label htmlFor={'em-' + g}>{t('em_g_' + g)}</label>
          <select id={'em-' + g} value={d.prefs[g]} onChange={e => set(g, e.target.value)}>{CHOICES.map(c => <option key={c} value={c}>{t('em_' + c, { hour: hourText(d.digest_hour) })}</option>)}</select></li>)}</ul></>
        : <p className="notice">{t('em_no_address')}</p>}
    </section>
  );
}

function MySessions() {
  const { t, time } = useI18n(), { show, attempt } = useToast(), { user } = useSession();
  const state = useLoad(() => api.get('/auth/sessions'), []), [ask, setAsk] = useState(false);
  const end = async url => {
    const r = await attempt(() => api.del(url), null);
    if (r) show(t('ses_ended', { n: r.ended ?? 1 }));
    setAsk(false); state.reload();
  };
  return (
    <section className="card ses-card">
      <h2>{t('ses_mine')}</h2><p className="muted">{t('ses_mine_d')}</p>
      <Loaded state={state}>{({ sessions }) => <>
        <ul className="ses-list">{sessions.map(s => <li key={s.ref}>
          <div><Device s={s} /><div className="muted small"><bdi>{s.ip}</bdi> · {t('ses_start')}: {time(s.created_at)} · {t('ses_last')}: {time(s.last_seen_at)}</div></div>
          {!s.current && <button className="btn small" aria-label={t('ses_end_label', { name: user.full_name, device: s.device ?? t('ses_unknown') })} onClick={() => end('/auth/sessions/' + s.ref)}>{t('ses_end')}</button>}</li>)}</ul>
        {sessions.length > 1 && <button className="btn" onClick={() => setAsk(true)}>{t('ses_end_others')}</button>}</>}</Loaded>
      {ask && <Confirm title={t('ses_end_others')} note={t('ses_end_user_ask_me')} action={t('confirm')} onClose={() => setAsk(false)} onConfirm={() => end('/auth/sessions')} />}
    </section>
  );
}

function TwoFactorDialog({ kind, onClose }) {
  const { t } = useI18n();
  const [password, setPassword] = useState(''), [code, setCode] = useState(''), [setup, setSetup] = useState(null), [codes, setCodes] = useState(null);
  const title = t(codes ? 'recovery_title' : { enable: 'enable_2fa', disable: 'disable_2fa', codes: 'renew_codes' }[kind]);
  const second = code.includes('-') ? { recovery_code: code } : { code };
  const submit = async () => {
    if (kind === 'enable') setSetup(await api.post('/auth/2fa/setup', { current_password: password }));
    else if (kind === 'codes') setCodes((await api.post('/auth/2fa/recovery-codes', { current_password: password, ...second })).recovery_codes);
    else { await api.post('/auth/2fa/disable', { current_password: password, ...second }); onClose(); }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      {codes ? <RecoveryCodes codes={codes} onDone={onClose} /> : setup ? <><p>{t('scan_text')}</p><Enrol setup={setup} onCodes={setCodes} /></> : (
        <Form submit={t('confirm')} onCancel={onClose} onSubmit={submit}>
          <Input label={t('current_password')} type="password" autoComplete="current-password" dir="ltr" required value={password} onChange={setPassword} />
          {kind !== 'enable' && <Input label={`${t('code')} / ${t('recovery_code')}`} dir="ltr" autoComplete="one-time-code" required value={code} onChange={setCode} />}
        </Form>
      )}
    </Dialog>
  );
}
