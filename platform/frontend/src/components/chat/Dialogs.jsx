import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/index.jsx';
import { api, qs } from '../../lib/api.js';
import { Dialog, Form, Input, Loaded, useLoad } from '../ui.jsx';

// A new channel in `project`, or another name for `channel`.
export function ChannelForm({ project, channel, onClose, onDone }) {
  const { t, nm } = useI18n(), [name, setName] = useState(channel?.name ?? ''), url = `/projects/${project.id}/channels`;
  return (
    <Dialog title={channel ? t('chat_rename') : t('chat_new_channel_in', { name: nm(project) })} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => onDone(await (channel ? api.patch(`${url}/${channel.id}`, { name }) : api.post(url, { name })))}>
        <Input label={t('chat_channel_name')} hint={t('chat_channel_hint')} required autoFocus maxLength={80} value={name} onChange={setName} />
      </Form>
    </Dialog>
  );
}

// The people the server allows, by name; choosing one opens the thread with them.
export function NewDirect({ onClose, onDone }) {
  const { t, errText } = useI18n(), [typed, setTyped] = useState(''), [q, setQ] = useState(''), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => { const id = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(id); }, [typed]);
  const state = useLoad(() => api.get('/chat/people' + qs({ q })), [q]);
  const pick = async id => { if (busy) return; setBusy(true); setError(null); try { onDone((await api.post('/chat/threads', { user_id: id })).id); } catch (e) { setError(e); setBusy(false); } };
  return (
    <Dialog title={t('chat_new_direct')} onClose={onClose}>
      <Input label={t('chat_find_person')} hint={t('chat_people_hint')} type="search" autoFocus maxLength={60} value={typed} onChange={setTyped} />
      {error && <p className="form-error" role="alert">{errText(error)}</p>}
      <Loaded state={state}>{({ people, more }) => (people.length ? <>
        <ul className="chat-people">{people.map(p => <li key={p.id}><button type="button" className="link" disabled={busy} onClick={() => pick(p.id)}><bdi>{p.full_name}</bdi> <bdi className="muted small">@{p.username}</bdi></button></li>)}</ul>
        {more && <p className="muted small">{t('chat_people_more', { n: people.length })}</p>}
      </> : <p className="muted">{t('chat_people_none')}</p>)}</Loaded>
      <div className="dialog-actions"><button className="btn" onClick={onClose}>{t('cancel')}</button></div>
    </Dialog>
  );
}
