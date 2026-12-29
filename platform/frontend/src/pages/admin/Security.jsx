import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog, Form, Input, Loaded, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { useSession } from '../../lib/session.jsx';
import '../../styles/admin-security.css';

const MODES = ['optional', 'admins', 'required'];       // from loose to strict, as on the server
const GROUPS = [['sessions', ['session_hours', 'idle_minutes']], ['attempts', ['max_failed_logins', 'lock_minutes']], ['passwords', ['password_min', 'password_min_admin']]];

export default function Security() {
  const { t } = useI18n(), { user, refresh } = useSession();
  const state = useLoad(() => api.get('/security/policy'), []);
  return (
    <>
      <div className="head"><h1>{t('adm_security')}</h1></div>
      <p className="muted">{t('sec_intro')}</p>
      {user.mfa_required && !user.totp_enabled && <p className="notice">{t('sec_me_off')} <Link to="/profile">{t('sec_me_link')}</Link></p>}
      <Loaded state={state}>{d => <Policy key={JSON.stringify(d.policy)} {...d} onSaved={() => { refresh(); state.reload(); }} />}</Loaded>
    </>
  );
}

function Policy({ policy, limits, without_2fa, onSaved }) {
  const { t, field } = useI18n();
  const [f, set] = useState(policy), [review, setReview] = useState(null);
  // only what differs is sent, so a value of the server file outside these ranges stays as it is
  const changes = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k in limits && v !== '' ? Number(v) : v]).filter(([k, v]) => v !== policy[k]));
  const dirty = Object.keys(changes).length > 0;
  return (<>
    <form className="sec" onSubmit={e => { e.preventDefault(); if (dirty) setReview(changes); }}>
      <section className="card sec-modes" role="radiogroup" aria-labelledby="sec-mfa"><h2 id="sec-mfa">{t('sec_mfa')}</h2>
        {MODES.map(m => <label key={m}><input type="radio" name="mfa_mode" checked={f.mfa_mode === m} onChange={() => set({ ...f, mfa_mode: m })} />
          <span>{t('sec_mfa_' + m)}</span><small className="muted">{t(`sec_mfa_${m}_d`, { n: m === 'admins' ? without_2fa.admins : without_2fa.everyone })}</small></label>)}
      </section>
      {GROUPS.map(([g, keys]) => <section key={g} className="card"><h2>{t('sec_' + g)}</h2>
        <div className="two-col">{keys.map(k => { const { min, max } = limits[k]; return (
          <Input key={k} label={field(k)} hint={t(k === 'password_min_admin' ? 'sec_admin_hint' : 'sec_range', { min, max })} type="number" inputMode="numeric" step={1} required
            min={Math.min(min, policy[k])} max={Math.max(max, policy[k])} value={f[k]} onChange={v => set({ ...f, [k]: v })} />); })}</div>
        {g !== 'sessions' && <p className="muted small">{t(`sec_${g}_d`)}</p>}</section>)}
      <div className="sec-foot">{dirty && <button type="button" className="btn" onClick={() => set(policy)}>{t('sec_undo')}</button>}<button className="btn primary" disabled={!dirty}>{t('sec_review')}</button></div>
    </form>
    {review && <Review policy={policy} changes={review} limits={limits} without={without_2fa} onClose={() => setReview(null)} onSaved={onSaved} />}
  </>);
}

// What changes and what it does to people signed in now. A looser rule asks for the password (the server decides).
function Review({ policy, changes, limits, without, onClose, onSaved }) {
  const { t, field } = useI18n(), { user } = useSession(), { show } = useToast();
  const [password, setPassword] = useState(''), [code, setCode] = useState('');
  const by = k => (k in changes ? changes[k] - policy[k] : 0), rank = m => MODES.indexOf(m);
  const mfa = 'mfa_mode' in changes ? rank(changes.mfa_mode) - rank(policy.mfa_mode) : 0;
  const looser = mfa < 0 || Object.entries(limits).some(([k, l]) => by(k) * l.looser > 0);
  const everyone = changes.mfa_mode === 'required', n = everyone ? without.everyone : without.admins;
  const shown = (k, v) => (k === 'mfa_mode' ? t('sec_mfa_' + v) : v);
  const save = async () => {
    await api.patch('/security/policy', { ...changes, ...(looser ? { current_password: password } : {}),
      ...(looser && user.totp_enabled ? (code.includes('-') ? { recovery_code: code } : { code }) : {}) });
    show(t('saved')); onClose(); onSaved();
  };
  return (
    <Dialog title={t('sec_confirm')} onClose={onClose}>
      <ul className="sec-changes">{Object.entries(changes).map(([k, v]) => <li key={k}><span>{field(k)}</span><strong>{t('sec_from_to', { from: shown(k, policy[k]), to: shown(k, v) })}</strong></li>)}</ul>
      {mfa > 0 && n > 0 && <p className="notice">{t('sec_note_mfa', { n })}{!user.totp_enabled && <> {t('sec_note_mfa_me')}</>}</p>}
      {(by('session_hours') < 0 || by('idle_minutes') < 0) && <p className="notice">{t('sec_note_shorter')}</p>}
      {by('session_hours') > 0 && <p>{t('sec_note_longer')}</p>}
      {looser && <p>{t('sec_note_looser')}</p>}
      <Form submit={t('confirm')} onCancel={onClose} onSubmit={save}>
        {looser && <Input label={t('current_password')} type="password" autoComplete="current-password" dir="ltr" required value={password} onChange={setPassword} />}
        {looser && user.totp_enabled && <Input label={`${t('code')} / ${t('recovery_code')}`} dir="ltr" autoComplete="one-time-code" required value={code} onChange={setCode} />}
      </Form>
    </Dialog>
  );
}
