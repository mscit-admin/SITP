import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LangButton } from '../components/LangButton.jsx';
import { Form, Input, useLoad } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import { AuthHead } from './SignIn.jsx';

// The page behind the link of an invitation or of a new password. The secret part follows the #, which a browser
// sends to no server, and leaves the address bar at once.
let token = null;
const readToken = () => { if (location.hash) { token = location.hash.slice(1); history.replaceState(null, '', location.pathname); } return token; };

export default function SetPassword() {
  const { t, errText, setLang } = useI18n(), { refresh } = useSession(), nav = useNavigate();
  const [secret] = useState(readToken), [f, set] = useState({ next: '', again: '' }), [mismatch, setMismatch] = useState(false), [done, setDone] = useState(false);
  const { data: d, error, loading } = useLoad(async () => { const x = await api.post('/auth/link', { token: secret ?? '' }); setLang(x.language); return x; }, []);
  const leave = async () => { token = null; await refresh(); nav('/', { replace: true }); };
  return (
    <main className="auth">
      <div className="card">
        <AuthHead />
        <h1>{t('em_choose')}</h1>
        {done ? <><p className="notice good" role="status">{t('em_chosen')}</p><button className="btn primary" onClick={leave}>{t('sign_in')}</button></>
          : loading ? <p className="muted">{t('loading')}</p>
            : error ? <><p className="form-error" role="alert">{errText(error)}</p><button className="btn" onClick={leave}>{t('sign_in')}</button></> : (
              <Form submit={t('save')} onSubmit={async () => {
                setMismatch(f.next !== f.again);
                if (f.next !== f.again) return;
                await api.post('/auth/link/password', { token: secret, new_password: f.next });
                setDone(true);
              }}>
                <Input label={t('username')} dir="ltr" autoComplete="username" readOnly value={d.username} onChange={() => {}} />
                <Input label={t('new_password')} hint={t('password_rules', { min: d.password_min })} type="password" autoComplete="new-password" dir="ltr" required autoFocus value={f.next} onChange={v => set({ ...f, next: v })} />
                <Input label={t('repeat_password')} type="password" autoComplete="new-password" dir="ltr" required value={f.again} onChange={v => set({ ...f, again: v })} />
                {mismatch && <p className="form-error" role="alert">{t('password_mismatch')}</p>}
              </Form>)}
        <div className="auth-foot"><LangButton /></div>
      </div>
    </main>
  );
}
