import { useEffect, useState } from 'react';
import Proof from '../../components/Proof.jsx';
import { Check, Confirm, Copyable, Dialog, Form, Input, Loaded, Select, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { useSession } from '../../lib/session.jsx';
import { hourText } from './Email.jsx';
import Offsite from './Offsite.jsx';
import { Bytes } from './System.jsx';
import '../../styles/admin-backups.css';

const DAY = 86400_000;

export default function Backups() {
  const { t, time } = useI18n(), { attempt } = useToast(), state = useLoad(() => api.get('/backups'), []), d = state.data;
  const [ask, setAsk] = useState(null), [keys, setKeys] = useState(null), [away, setAway] = useState(null);        // ask: { kind, file? }
  useEffect(() => { if (!d?.running) return; const id = setInterval(state.reload, 1500); return () => clearInterval(id); }, [d?.running, state.reload]);
  const copying = !!d?.offsite?.running;                  // may take hours on a slow line
  useEffect(() => { if (!copying) return; const id = setInterval(state.reload, 4000); return () => clearInterval(id); }, [copying, state.reload]);
  if (away) return <Restoring name={away} onBack={() => { setAway(null); state.reload(); }} />;
  const close = () => setAsk(null), make = async () => { await attempt(() => api.post('/backups'), null); state.reload(); };
  return (
    <>
      <div className="head"><h1>{t('adm_backups')}</h1>{d?.key && <button className="btn primary" disabled={!!d.running} onClick={make}>{t(d.running ? 'bk_running' : 'bk_now')}</button>}</div>
      <Loaded state={state}>{() => !d.ready ? <NotReady /> : <>
        {d.last_restore && Date.now() - new Date(d.last_restore.at) < 7 * DAY && <LastRestore r={d.last_restore} />}
        {!d.key ? <section className="card narrow bk-card"><h2>{t('bk_start')}</h2><p>{t('bk_start_d')}</p><p className="muted">{t('bk_key_d')}</p><button className="btn primary" onClick={() => setAsk({ kind: 'key' })}>{t('bk_key_make')}</button></section> : <>
          {d.state.error && <p className="notice bad" role="alert">{t('bk_failed', { time: time(d.state.error_at) })} {t('err_' + d.state.error)}</p>}
          {d.files.length > 0 && !d.offsite.healthy && (d.state.downloaded_at || !d.offsite.last_copy_at) && !(Date.now() - new Date(d.state.downloaded_at ?? 0) < d.limits.off_server_days * DAY) && <p className="notice">{t(d.state.downloaded_at ? 'bk_old_copy' : 'bk_no_copy')}</p>}
          <Files d={d} onRestore={file => setAsk({ kind: 'restore', file })} onRemove={file => setAsk({ kind: 'remove', file })} onDownload={() => setTimeout(state.reload, 2000)} />
          <div className="two-col"><Plan key={JSON.stringify(d.settings)} d={d} onSaved={state.reload} />
            <section className="card"><h2>{t('bk_key')}</h2><p>{t('bk_key_on', { time: time(d.key.at) })}</p><p className="muted">{t('bk_key_lost')}</p>
              <div className="row"><button className="btn" onClick={() => setAsk({ kind: 'show' })}>{t('bk_key_show')}</button><button className="btn" onClick={() => setAsk({ kind: 'key' })}>{t('bk_key_new')}</button></div></section></div>
          <Offsite d={d.offsite} limits={d.limits} reload={state.reload} />
        </>}
      </>}</Loaded>
      {ask?.kind === 'key' && <NewKey again={!!d.key} onClose={() => { close(); state.reload(); }} />}
      {ask?.kind === 'show' && <Proof title={t('bk_key_show')} note={t('bk_key_show_d')} onClose={close} onSubmit={async p => { setKeys((await api.post('/backups/key/show', p)).keys); close(); }} />}
      {keys && <Dialog title={t('bk_key')} onClose={() => setKeys(null)}>{keys.map((k, i) => <div key={k.id}><p className="muted small">{t(i ? 'bk_key_old' : 'bk_key_now', { time: time(k.at) })}</p><Copyable text={k.recovery_key} /></div>)}
        <div className="dialog-actions"><button className="btn primary" onClick={() => setKeys(null)}>{t('close')}</button></div></Dialog>}
      {ask?.kind === 'remove' && <Confirm title={t('bk_remove')} note={t('bk_remove_ask', { time: time(ask.file.at) })} action={t('bk_remove')} onClose={close} onConfirm={async () => { await attempt(() => api.del('/backups/' + ask.file.name)); close(); state.reload(); }} />}
      {ask?.kind === 'restore' && <Proof title={t('bk_restore_title', { time: time(ask.file.at) })} action={t('bk_restore')} onClose={close} onSubmit={async p => { await api.post(`/backups/${ask.file.name}/restore`, p); close(); setAway(ask.file.name); }}>
        <ul className="bk-facts"><li>{t('bk_restore_1', { time: time(ask.file.at) })}</li><li>{t('bk_restore_2')}</li><li>{t('bk_restore_3')}</li></ul></Proof>}
    </>
  );
}

function NotReady() {
  const { t } = useI18n();
  return <section className="card narrow bk-card"><h2>{t('bk_not_ready')}</h2><p>{t('bk_not_ready_d')}</p><Copyable text="sudo bash /opt/projects/SITP/platform/deploy/install.sh" /></section>;
}
function LastRestore({ r }) {
  const { t, time } = useI18n();
  return <p className={'notice ' + (r.ok ? 'good' : 'bad')} role="status">{t(r.ok ? 'bk_restored' : 'bk_not_restored', { time: time(r.at), name: r.name })} {r.ok ? r.safety && t('bk_safety', { name: r.safety }) : t('err_' + r.error)}</p>;
}

function Files({ d, onRestore, onRemove, onDownload }) {
  const { t, time } = useI18n();
  if (!d.files.length) return <p className="empty muted">{t(d.running ? 'bk_first' : 'bk_none')}</p>;
  return (
    <section className="block"><div className="table-wrap"><table>
      <thead><tr><th>{t('bk_when')}</th><th>{t('bk_kind')}</th><th>{t('bk_size')}</th>{d.offsite.settings.offsite_enabled && <th>{t('of_there')}</th>}<th>{t('actions')}</th></tr></thead>
      <tbody>{d.files.map(f => <tr key={f.name}><td className="nowrap"><strong>{time(f.at)}</strong><div className="muted small">{t('bk_version', { v: f.version })}</div></td>
        <td><Tag kind={f.kind === 'before-restore' ? 'warn' : ''}>{t('bk_k_' + f.kind.replace('-', '_'))}</Tag>{!f.readable && <div className="muted small">{t('err_backup_wrong_key')}</div>}</td><td className="nowrap"><Bytes n={f.size} /></td>{d.offsite.settings.offsite_enabled && <td><Tag kind={f.copied ? 'good' : ''}>{t(f.copied ? 'of_copied' : 'of_not_copied')}</Tag></td>}
        <td><span className="row"><a className="btn small" href={'/api/backups/' + f.name} download onClick={onDownload}>{t('bk_download')}</a>
          {f.readable && <button className="btn small" disabled={!!d.running} onClick={() => onRestore(f)}>{t('bk_restore')}</button>}<button className="btn small" disabled={!!d.running} onClick={() => onRemove(f)}>{t('bk_remove')}</button></span></td></tr>)}</tbody>
    </table></div><p className="muted small perm-note">{t('bk_files_d')}</p></section>
  );
}

function Plan({ d, onSaved }) {
  const { t } = useI18n(), { show } = useToast(), [f, set] = useState(d.settings);
  return (
    <section className="card"><h2>{t('bk_plan')}</h2>
      <Form onSubmit={async () => { await api.patch('/backups', { ...f, hour: Number(f.hour), keep: Number(f.keep) }); show(t('saved')); onSaved(); }}>
        <Check label={t('field_daily')} value={f.daily} onChange={v => set({ ...f, daily: v })} />
        <div className="two-col tight"><Select label={t('field_hour')} value={f.hour} disabled={!f.daily} onChange={v => set({ ...f, hour: v })} options={Array.from({ length: 24 }, (_, h) => [h, hourText(h)])} />
          <Input label={t('field_keep')} hint={t('bk_keep_d')} type="number" inputMode="numeric" required min={d.limits.keep.min} max={d.limits.keep.max} value={f.keep} onChange={v => set({ ...f, keep: v })} /></div>
      </Form></section>
  );
}

// Password → the key, once → typed back from where it was saved.
function NewKey({ again, onClose }) {
  const { t } = useI18n(), { show } = useToast(), [key, setKey] = useState(null), [back, setBack] = useState(null);
  if (!key) return <Proof title={t(again ? 'bk_key_new' : 'bk_key_make')} note={t(again ? 'bk_key_new_d' : 'bk_key_make_d')} onClose={onClose} onSubmit={async p => setKey((await api.post('/backups/key', p)).recovery_key)} />;
  const file = 'data:text/plain;charset=utf-8,' + encodeURIComponent(`${t('app')}\r\n${t('bk_key')}: ${key}\r\n${new Date().toISOString().slice(0, 10)}\r\n`);
  return (
    <Dialog title={t('bk_key')} onClose={onClose}>
      {back === null ? <><p>{t('bk_key_save')}</p><Copyable text={key} /><p className="muted">{t('bk_key_where')}</p>
        <div className="dialog-actions"><a className="btn" href={file} download="recovery-key.txt">{t('bk_key_file')}</a><button className="btn primary" onClick={() => setBack('')}>{t('bk_key_saved')}</button></div></> : (
        <Form submit={t('bk_key_use')} onSubmit={async () => { await api.post('/backups/key/confirm', { recovery_key: back }); show(t('bk_key_done')); onClose(); }}>
          <p>{t('bk_key_back')}</p><Input label={t('bk_key')} dir="ltr" autoComplete="off" autoCapitalize="characters" spellCheck={false} required autoFocus value={back} onChange={setBack} />
          <button type="button" className="link" onClick={() => setBack(null)}>{t('bk_key_again')}</button></Form>)}
    </Dialog>
  );
}

// The service stops, restores and starts again. The end is seen from outside: it was away, and it answers again.
function Restoring({ name, onBack }) {
  const { t } = useI18n(), { refresh } = useSession(), [slow, setSlow] = useState(false);
  useEffect(() => {
    let gone = false, live = true;
    const start = Date.now(), look = async () => {
      if (!live) return;
      try {
        const me = await api.get('/auth/me');
        if (!live) return;
        if (me.stage !== 'done') return refresh();        // restored: everybody signs in again
        if (gone) return onBack();                        // it came back as it was: the page says why
      } catch { gone = true; }
      if (Date.now() - start > 120_000) setSlow(true);
      setTimeout(look, 1000);
    };
    const id = setTimeout(look, 1000);
    return () => { live = false; clearTimeout(id); };
  }, []);                                                 // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="empty" role="status"><h1>{t('bk_restoring')}</h1><p className="muted">{t('bk_restoring_d')}</p><p className="code"><bdi>{name}</bdi></p>{slow && <p className="notice">{t('bk_restoring_slow')}</p>}</div>;
}
