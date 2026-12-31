import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import '../styles/watch.css';
import { itemUrl } from './ItemForm.jsx';
import { useLoad, useToast } from './ui.jsx';

// Follow or stop following a task, and who follows it. stamp: changes when something may have changed that (a note was written).
export default function WatchButton({ p, task, stamp }) {
  const { t } = useI18n(), { attempt } = useToast(), [busy, setBusy] = useState(false);
  const url = itemUrl(p, 'task', task.id) + '/watch', state = useLoad(() => api.get(url), [url, task.version, stamp]);
  if (!state.data) return state.error && <p className="wt" role="alert">{t('wt_failed')} <button className="link" onClick={state.reload}>{t('retry')}</button></p>;
  const { watching, watchers } = state.data;
  const change = async () => { setBusy(true); await attempt(() => (watching ? api.del(url) : api.put(url, {})), null); await state.reload(); setBusy(false); };
  return (
    <div className="wt">
      {p.editable && !task.archived_at && <button className="btn" disabled={busy} onClick={change}>{t(watching ? 'wt_stop' : 'wt_follow')}</button>}
      {watchers.length ? <details><summary>{t('wt_people', { n: watchers.length })}</summary><ul>{watchers.map(w => <li key={w.username}><bdi title={'@' + w.username}>{w.full_name}</bdi></li>)}</ul></details> : <small className="muted">{t('wt_none')}</small>}
      <small className="muted" role="status">{t(watching ? 'wt_on' : 'wt_off')}</small>
    </div>
  );
}
