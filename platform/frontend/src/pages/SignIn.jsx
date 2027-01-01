import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LangButton } from '../components/LangButton.jsx';
import { Form, Input } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { Logo, useBranding } from '../lib/branding.jsx';
import { useSession } from '../lib/session.jsx';

const codeProps = { inputMode: 'numeric', autoComplete: 'one-time-code', dir: 'ltr', maxLength: 6, required: true };

export function RecoveryCodes({ codes, onDone }) {
  const { t } = useI18n();
  return <><p>{t('recovery_text')}</p><ul className="codes" dir="ltr">{codes.map(c => <li key={c}><code>{c}</code></li>)}</ul>
    <button className="btn primary" onClick={onDone}>{t('saved_codes')}</button></>;
}
// Shows the QR code of `setup` ({ secret, qr }) and confirms it with a first code.
export function Enrol({ setup, onCodes }) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  return (
    <Form submit={t('confirm')} onSubmit={async () => onCodes((await api.post('/auth/2fa/enable', { code })).recovery_codes)}>
      <img className="qr" src={setup.qr} alt="" width={220} height={220} />
      <p className="muted">{t('manual_key')}<br /><code dir="ltr">{setup.secret.match(/.{1,4}/g).join(' ')}</code></p>
      <Input label={t('code')} value={code} onChange={setCode} {...codeProps} />
    </Form>
  );
}

export function AuthHead() {
  const { t, lang } = useI18n(), brand = useBranding(), message = brand['message_' + lang];
  return <div className="auth-head">{brand.logo ? <Logo src={brand.logo} /> : <span className="side-mark" aria-hidden="true">{[...t('app').trim()][0]}</span>}<p className="brand">{t('app')}</p>{message && <p className="muted pre">{message}</p>}</div>;
}
export default function SignIn() {
  const { t, errText } = useI18n();
  const { stage, expired, still, refresh, signOut } = useSession();
  return (
    <main className="auth">
      <div className="card">
        <AuthHead />
        {stage === 'verify' ? <Verify onDone={refresh} /> : stage === 'enroll' ? <FirstEnrolment onDone={refresh} /> : (
          <>{expired && <p className="notice" role="status">{errText({ code: 'not_authenticated' })}</p>}{still && <p className="notice" role="status">{t('at_still')}</p>}<Credentials onDone={refresh} /></>
        )}
        <div className="auth-foot"><LangButton />{stage !== 'signed_out' && <button className="link" onClick={signOut}>{t('back')}</button>}</div>
      </div>
    </main>
  );
}

function Credentials({ onDone }) {
  const { t } = useI18n(), { forgot } = useSession();
  const [username, setUsername] = useState(''), [password, setPassword] = useState('');
  return (
    <><h1>{t('sign_in')}</h1>
      <Form submit={t('sign_in')} onSubmit={async () => { await api.post('/auth/login', { username, password }); await onDone(); }}>
        <Input label={t('username_or_email')} value={username} onChange={setUsername} autoComplete="username" autoCapitalize="none" dir="ltr" required autoFocus />
        <Input label={t('password')} type="password" value={password} onChange={setPassword} autoComplete="current-password" dir="ltr" required />
      </Form>
      {forgot && <Link className="link" to="/forgot-password">{t('fp_ask')}</Link>}</>
  );
}
function Verify({ onDone }) {
  const { t } = useI18n();
  const [recovery, setRecovery] = useState(false), [code, setCode] = useState('');
  return (
    <><h1>{t('verify_title')}</h1>{!recovery && <p>{t('verify_text')}</p>}
      <Form submit={t('confirm')} onSubmit={async () => { await api.post('/auth/2fa/verify', recovery ? { recovery_code: code } : { code }); await onDone(); }}>
        {recovery ? <Input key="r" label={t('recovery_code')} value={code} onChange={setCode} dir="ltr" required autoFocus placeholder="xxxx-xxxx-xxxx" />
          : <Input key="c" label={t('code')} value={code} onChange={setCode} autoFocus {...codeProps} />}
      </Form>
      <button className="link" onClick={() => { setRecovery(!recovery); setCode(''); }}>{t(recovery ? 'use_app' : 'use_recovery')}</button></>
  );
}
function FirstEnrolment({ onDone }) {
  const { t, errText } = useI18n();
  const [setup, setSetup] = useState(null), [codes, setCodes] = useState(null), [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    api.post('/auth/2fa/setup').then(s => live && setSetup(s), e => live && setError(e));
    return () => { live = false; };
  }, []);
  if (codes) return <><h1>{t('recovery_title')}</h1><RecoveryCodes codes={codes} onDone={onDone} /></>;
  return <><h1>{t('enroll_title')}</h1><p>{t('enroll_text')}</p>
    {error ? <p className="form-error" role="alert">{errText(error)}</p> : setup ? <Enrol setup={setup} onCodes={setCodes} /> : <p className="muted">{t('loading')}</p>}</>;
}
