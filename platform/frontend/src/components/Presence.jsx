import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useToast } from './ui.jsx';

const clock = wall => <bdi dir="ltr" className="num">{wall?.slice(11)}</bdi>;
const split = (text, value) => { const [a, b] = text.split('{time}'); return <>{a}{value}{b}</>; };

// Here or gone, since when, and the one button that changes it. now: from the server; without it, it is read here.
export default function Presence({ now: given, onChange, small = false }) {
  const { t } = useI18n(), { attempt } = useToast(), [now, setNow] = useState(given ?? null), [busy, setBusy] = useState(false);
  useEffect(() => { if (given) setNow(given); else api.get('/attendance/now').then(r => setNow(r.mine ? r : null), () => {}); }, [given]);
  if (!now) return null;
  const go = async () => {
    setBusy(true);
    const r = await attempt(() => api.post(now.present ? '/attendance/out' : '/attendance/in'), t(now.present ? 'at_out_done' : 'at_in_done'));
    if (r) setNow({ ...now, ...r });
    setBusy(false); onChange?.();
  };
  return (
    <div className={'at-now' + (small ? ' small' : '')}>
      <span className={'at-dot' + (now.present ? ' on' : '')} aria-hidden="true" />
      <span role="status">{now.present ? split(t('at_here_since'), clock(now.since)) : now.left ? split(t('at_left_at'), clock(now.left)) : t('at_not_yet')}</span>
      <button type="button" className={'btn' + (small ? ' small' : ' primary')} disabled={busy} onClick={go}>{t(now.present ? 'at_out' : now.arrived ? 'at_back' : 'at_in')}</button>
    </div>
  );
}
