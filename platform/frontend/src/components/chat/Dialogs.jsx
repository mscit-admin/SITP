import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/index.jsx';
import { api, qs } from '../../lib/api.js';
import { Dialog, Form, Input, Loaded, Select, useLoad } from '../ui.jsx';

// The name of a public channel of `project` and who writes in it. The general channel keeps its name.
export function ChannelForm({ project, channel, onClose, onDone }) {
  const { t } = useI18n(), [name, setName] = useState(channel.name), [post, setPost] = useState(channel.post), url = `/projects/${project.id}/channels`;
  // only what was changed here: somebody else may have changed the rest meanwhile
  const save = () => { const b = { ...(name.trim() !== channel.name ? { name } : {}), ...(post !== channel.post ? { post } : {}) }; return Object.keys(b).length ? api.patch(`${url}/${channel.id}`, b) : channel; };
  return (
    <Dialog title={t('chat_rename')} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => onDone(await save())}>
        {!channel.is_general && <Input label={t('chat_channel_name')} hint={t('chat_channel_hint')} required autoFocus maxLength={80} value={name} onChange={setName} />}
        <Select label={t('field_post')} hint={t('chat_post_hint')} value={post} onChange={setPost} options={[['all', t('chat_post_all')], ['managers', t('chat_post_managers')]]} />
      </Form>
    </Dialog>
  );
}

// The people the server allows, shown only for what is typed; choosing one opens the thread with them.
export function NewDirect({ onClose, onDone }) {
  const { t, errText } = useI18n(), [typed, setTyped] = useState(''), [q, setQ] = useState(''), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => { const id = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(id); }, [typed]);
  const state = useLoad(() => (q ? api.get('/chat/people' + qs({ q })) : Promise.resolve({ people: [], more: false })), [q]);
  const pick = async id => { if (busy) return; setBusy(true); setError(null); try { onDone((await api.post('/chat/threads', { user_id: id })).id); } catch (e) { setError(e); setBusy(false); } };
  return (
    <Dialog title={t('chat_new_direct')} onClose={onClose}>
      <Input label={t('chat_find_person')} placeholder={t('chat_type_name')} autoComplete="off" hint={t('chat_people_hint')} type="search" autoFocus maxLength={60} value={typed} onChange={setTyped} />
      {error && <p className="form-error" role="alert">{errText(error)}</p>}
      {typed.trim() && q && <Loaded state={state}>{({ people, more }) => (people.length ? <>
        <ul className="chat-people">{people.map(p => <li key={p.id}><button type="button" className="link" disabled={busy} onClick={() => pick(p.id)}><bdi>{p.full_name}</bdi> <bdi className="muted small">@{p.username}</bdi>{p.about && <span className="muted small"> · <bdi>{p.about}</bdi></span>}</button></li>)}</ul>
        {more && <p className="muted small">{t('chat_people_more', { n: people.length })}</p>}
      </> : <p className="muted">{t('chat_people_none')}</p>)}</Loaded>}
      <div className="dialog-actions"><button className="btn" onClick={onClose}>{t('cancel')}</button></div>
    </Dialog>
  );
}
