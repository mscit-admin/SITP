import { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { itemUrl } from './ItemForm.jsx';
import { Area, Form, Loaded, useLoad } from './ui.jsx';

// The notes of a task, newest first, and the form for a new one.
export default function Notes({ p, task, canAdd }) {
  const { t, time } = useI18n();
  const url = itemUrl(p, 'task', task.id) + '/notes';
  const state = useLoad(() => api.get(url), [url]);
  const [text, setText] = useState('');
  return (
    <>
      {canAdd && <Form submit={t('add_note')} onSubmit={async () => { await api.post(url, { text }); setText(''); await state.reload(); }}>
        <Area label={t('write_note')} required maxLength={4000} value={text} onChange={setText} /><small className="muted">{t('notes_kept')}</small></Form>}
      <Loaded state={state}>{({ notes }) => (notes.length ? <ul className="notes">{notes.map(n => <li key={n.id}><p className="pre" dir="auto">{n.text}</p><small className="muted"><bdi>{n.by_name}</bdi> · {time(n.at)}</small></li>)}</ul> : <p className="muted">{t('no_notes')}</p>)}</Loaded>
    </>
  );
}
