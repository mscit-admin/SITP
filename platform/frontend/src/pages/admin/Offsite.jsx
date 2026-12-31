import { useState } from 'react';
import Proof from '../../components/Proof.jsx';
import { Copyable, Form, Input, Tag, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { Bytes } from './System.jsx';
import '../../styles/admin-offsite.css';

const PLACE = ['offsite_host', 'offsite_port', 'offsite_username', 'offsite_folder'];       // as on the server: with the password
const USER = 'pmpcopy', FOLDER = '/backups';               // what the commands below make
const HOST_KEY = { 'ssh-ed25519': 'ed25519', 'ssh-rsa': 'rsa' };

// For the other server (Ubuntu). May be run again, for example with a new key. The keys are outside the account's own reach.
const commands = key => `id ${USER} >/dev/null 2>&1 || sudo useradd --system --no-create-home --home-dir / --shell /usr/sbin/nologin ${USER}
sudo install -d -m 755 -o root -g root /srv/pmp-copies
sudo install -d -m 700 -o ${USER} -g ${USER} /srv/pmp-copies${FOLDER}
echo 'restrict ${key}' | sudo tee /etc/ssh/${USER}_keys >/dev/null
sudo chmod 644 /etc/ssh/${USER}_keys
sudo tee /etc/ssh/sshd_config.d/60-${USER}.conf >/dev/null <<'END'
Match User ${USER}
    AuthorizedKeysFile /etc/ssh/${USER}_keys
    AuthenticationMethods publickey
    ChrootDirectory /srv/pmp-copies
    ForceCommand internal-sftp
    DisableForwarding yes
END
sudo sshd -t && sudo systemctl try-reload-or-restart ssh`;

export default function Offsite({ d, limits, reload }) {
  const { t, time } = useI18n(), { show, attempt } = useToast(), s = d.settings, on = s.offsite_enabled;
  const [ask, setAsk] = useState(null), [busy, setBusy] = useState(null), close = () => setAsk(null);        // ask: { kind, ... }
  const act = (name, fn) => async () => { setBusy(name); await attempt(fn, null); setBusy(null); reload(); };
  const saved = s.offsite_host && s.offsite_username && s.offsite_folder;
  const state = !on ? ['', 'off'] : d.error ? ['bad', 'of_failing'] : d.running ? ['info', 'of_running'] : d.healthy ? ['good', 'on'] : ['warn', 'of_waiting'];
  const turn = v => act('turn', async () => { await api.patch('/backups/offsite', { offsite_enabled: v }); });
  const scan = act('scan', async () => setAsk({ kind: 'trust', ...(await api.post('/backups/offsite/host-key/scan')) }));
  return (
    <section className="card of-card">
      <div className="row between"><h2>{t('of_title')}</h2><Tag kind={state[0]}>{t(state[1])}</Tag></div>
      <p>{t('of_intro')}</p>
      {!d.public_key ? <button className="btn primary" disabled={!!busy} onClick={act('key', () => api.post('/backups/offsite/key'))}>{t('of_begin')}</button> : <>
        {on && d.error && <p className="notice bad" role="alert">{t('of_failed', { time: time(d.error_at) })} {t('err_' + d.error)}</p>}
        {on && <p className="muted" role="status">{d.last_copy_at ? t('of_last_is', { time: time(d.last_copy_at) }) : t('of_none_there')} {d.running?.name && <>{t('of_sending')} <bdi className="of-name">{d.running.name}</bdi></>}</p>}
        <details open={!on || !!d.error}><summary>{t('of_setup')}</summary>
          <div className="of-steps">
            <div><h3>{t('of_1')}</h3><p>{t('of_1_d')}</p><Commands text={commands(d.public_key)} />
              <p className="muted small">{t('of_1_key')}</p><Copyable text={d.public_key} />
              <p className="muted small">{t('of_1_limit')}</p><button className="btn small" onClick={() => setAsk({ kind: 'key' })}>{t('of_key_new')}</button></div>
            <div><h3>{t('of_2')}</h3><Place key={JSON.stringify(s)} saved={s} limits={limits} onAsk={c => setAsk({ kind: 'place', c })} onSaved={() => { show(t('saved')); reload(); }} /></div>
            {saved && <div><h3>{t('of_3')}</h3><p>{t(d.host_key ? 'of_3_done' : 'of_3_d')}</p>{d.host_key && <p><code className="of-print" dir="ltr">{d.host_key.fingerprint}</code></p>}
              <button className={d.host_key ? 'btn small' : 'btn primary'} disabled={!!busy} onClick={scan}>{t(busy === 'scan' ? 'of_asking' : d.host_key ? 'of_3_again' : 'of_3_scan')}</button></div>}
            {saved && d.host_key && <div><h3>{t('of_4')}</h3><p>{t('of_4_d')}</p><Try onDone={reload} /></div>}
          </div>
        </details>
        {(on || (saved && d.host_key)) && <button className={on ? 'btn' : 'btn primary'} disabled={!!busy} onClick={turn(!on)}>{t(on ? 'of_off' : 'of_on')}</button>}
      </>}
      {ask?.kind === 'key' && <Proof title={t('of_key_new')} note={t('of_key_new_d')} onClose={close} onSubmit={async p => { await api.post('/backups/offsite/key', p); close(); reload(); }} />}
      {ask?.kind === 'place' && <Proof title={t('of_place_ask')} note={t('of_place_ask_d')} onClose={close} onSubmit={async p => { await api.patch('/backups/offsite', { ...ask.c, ...p }); show(t('saved')); close(); reload(); }} />}
      {ask?.kind === 'trust' && <Trust {...ask} onClose={close} onDone={() => { close(); reload(); }} />}
    </section>
  );
}

function Commands({ text }) {
  const { t } = useI18n(), { show } = useToast();
  return <div className="of-commands"><pre dir="ltr" tabIndex={0} aria-label={t('of_commands')}>{text}</pre><button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(text + '\n').then(() => show(t('copied')))}>{t('of_copy_commands')}</button></div>;
}

function Place({ saved, limits, onAsk, onSaved }) {
  const { t } = useI18n(), [f, set] = useState({ ...saved, offsite_username: saved.offsite_username || USER, offsite_folder: saved.offsite_folder || FOLDER });
  const field = (k, p = {}) => <Input label={t('field_' + k)} dir="ltr" autoCapitalize="none" autoComplete="off" spellCheck={false} required value={f[k]} onChange={v => set({ ...f, [k]: v })} {...p} />;
  const save = async () => {
    const { offsite_enabled, ...now } = { ...f, offsite_port: Number(f.offsite_port), offsite_keep: Number(f.offsite_keep) };
    const c = Object.fromEntries(Object.entries(now).filter(([k, v]) => (typeof v === 'string' ? v.trim() : v) !== saved[k]));
    if (Object.keys(c).some(k => PLACE.includes(k))) return onAsk(c);
    if (Object.keys(c).length) await api.patch('/backups/offsite', c);
    onSaved();
  };
  return (
    <Form onSubmit={save}>
      <div className="two-col tight">{field('offsite_host', { hint: t('of_host_d') })}{field('offsite_port', { type: 'number', inputMode: 'numeric', min: 1, max: 65535 })}
        {field('offsite_username')}{field('offsite_folder', { hint: t('of_folder_d') })}{field('offsite_keep', { type: 'number', inputMode: 'numeric', min: limits.offsite_keep.min, max: limits.offsite_keep.max, hint: t('of_keep_d') })}</div>
    </Form>
  );
}

function Try({ onDone }) {
  const { t } = useI18n(), [free, setFree] = useState();
  return (
    <Form submit={t('of_test')} onSubmit={async () => { setFree(undefined); try { setFree((await api.post('/backups/offsite/test')).free_bytes); } finally { onDone(); } }}>
      {free !== undefined && <p className="notice good" role="status">{t('of_test_ok')} {free !== null && <>{t('of_free')} <Bytes n={free} /></>}</p>}
    </Form>
  );
}

function Trust({ found, before, onClose, onDone }) {
  const { t } = useI18n(), same = before?.fingerprint === found.fingerprint;
  return (
    <Proof title={t('of_trust')} action={t('of_trust_yes')} onClose={onClose} onSubmit={async p => { await api.post('/backups/offsite/host-key', { fingerprint: found.fingerprint, ...p }); onDone(); }}>
      {before && <p className={'notice ' + (same ? 'good' : 'bad')}>{t(same ? 'of_trust_same' : 'of_trust_changed')}</p>}
      <p className="muted small">{t('of_trust_now')}</p><p><code className="of-print" dir="ltr">{found.fingerprint}</code></p>
      {before && !same && <><p className="muted small">{t('of_trust_before')}</p><p><code className="of-print" dir="ltr">{before.fingerprint}</code></p></>}
      <p>{t('of_trust_d')}</p><Copyable text={`ssh-keygen -lf /etc/ssh/ssh_host_${HOST_KEY[found.type] ?? 'ecdsa'}_key.pub`} />
    </Proof>
  );
}
