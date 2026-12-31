import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { useSession } from '../lib/session.jsx';
import { Dialog, Form, Input } from './ui.jsx';

// Asks for the password again (and the code, with two-step verification on) before something sensitive.
export default function Proof({ title, note, action, onClose, onSubmit, children }) {
  const { t } = useI18n(), { user } = useSession(), [password, setPassword] = useState(''), [code, setCode] = useState('');
  return (
    <Dialog title={title} onClose={onClose}>
      {note && <p>{note}</p>}{children}
      <Form submit={action ?? t('confirm')} onCancel={onClose} onSubmit={() => onSubmit({ current_password: password, ...(user.totp_enabled ? (code.includes('-') ? { recovery_code: code } : { code }) : {}) })}>
        <Input label={t('current_password')} type="password" autoComplete="current-password" dir="ltr" required value={password} onChange={setPassword} />
        {user.totp_enabled && <Input label={`${t('code')} / ${t('recovery_code')}`} dir="ltr" autoComplete="one-time-code" required value={code} onChange={setCode} />}
      </Form>
    </Dialog>
  );
}
