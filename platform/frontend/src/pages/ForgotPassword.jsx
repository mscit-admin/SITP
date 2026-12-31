import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LangButton } from '../components/LangButton.jsx';
import { Form, Input } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { AuthHead } from './SignIn.jsx';

// Says the same for every name: the page does not know, and must not tell, whether the account exists.
export default function ForgotPassword() {
  const { t } = useI18n();
  const [username, setUsername] = useState(''), [sent, setSent] = useState(false);
  return (
    <main className="auth">
      <div className="card">
        <AuthHead />
        <h1>{t('fp_title')}</h1>
        {sent ? <><p className="notice good" role="status">{t('fp_sent')}</p><p>{t('fp_valid')}</p><p className="muted">{t('fp_nothing')}</p></> : (
          <><p>{t('fp_intro')}</p>
            <Form submit={t('fp_send')} onSubmit={async () => { await api.post('/auth/forgot', { username }); setSent(true); }}>
              <Input label={t('username_or_email')} value={username} onChange={setUsername} autoComplete="username" autoCapitalize="none" dir="ltr" maxLength={200} required autoFocus />
            </Form></>
        )}
        <div className="auth-foot"><LangButton /><Link className="link" to="/">{t('fp_back')}</Link></div>
      </div>
    </main>
  );
}
