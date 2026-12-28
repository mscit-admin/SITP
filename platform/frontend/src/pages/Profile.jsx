import { useState } from 'react';
import { Dialog, Form, Input, Tag, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import { Enrol, RecoveryCodes } from './SignIn.jsx';

export function ChangePassword({ onDone }) {
  const { t } = useI18n();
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
      <Input label={t('new_password')} hint={t('password_rules')} type="password" autoComplete="new-password" dir="ltr" required value={f.next} onChange={v => set({ ...f, next: v })} />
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
      <h1>{t('profile')}</h1>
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
      {dialog && <TwoFactorDialog kind={dialog} onClose={close} />}
    </>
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
