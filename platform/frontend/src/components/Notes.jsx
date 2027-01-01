import { useMemo, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useLive } from '../lib/live.jsx';
import { useSession } from '../lib/session.jsx';
import { useArrival } from './Found.jsx';
import { itemUrl } from './ItemForm.jsx';
import { MentionArea, MentionText } from './Mentions.jsx';
import { Form, Loaded, useLoad } from './ui.jsx';

// The notes of a task, newest first, and the form for a new one.
export default function Notes({ p, task, canAdd, onAdded }) {
  const { t, time } = useI18n(), { user } = useSession();
  const url = itemUrl(p, 'task', task.id) + '/notes';
  const state = useLoad(() => api.get(url), [url]), members = useLoad(() => api.get(p.url + '/members'), [p.url]);
  const [text, setText] = useState(''), asked = useArrival('note', !!state.data);
  // those who see tasks; a client does not
  const people = useMemo(() => (members.data?.members ?? []).filter(m => m.role !== 'client'), [members.data]);
  const others = useMemo(() => people.filter(m => m.is_active && m.username !== user.username), [people, user.username]);
  useLive('notifications', d => { if (d?.task_id === task.id) state.reload(); });
  useLive('sync', state.reload);
  return (
    <>
      {canAdd && <Form submit={t('add_note')} onSubmit={async () => { await api.post(url, { text }); setText(''); await state.reload(); onAdded?.(); }}>
        <MentionArea label={t('write_note')} required maxLength={4000} people={others} value={text} onChange={setText} /><small className="muted">{t('mn_hint')} {t('notes_kept')}</small></Form>}
      <Loaded state={state}>{({ notes }) => (notes.length ? <ul className="notes">{notes.map(n => <li key={n.id} data-note={n.id} className={n.id === asked ? 'arrived' : undefined}><p className="pre" dir="auto"><MentionText text={n.text} people={people} code={p.project.code} projectId={p.id} /></p><small className="muted"><bdi>{n.by_name}</bdi> · {time(n.at)}</small></li>)}</ul> : <p className="muted">{t('no_notes')}</p>)}</Loaded>
    </>
  );
}
