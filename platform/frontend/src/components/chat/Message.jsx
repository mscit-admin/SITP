import { useState } from 'react';
import { useI18n } from '../../i18n/index.jsx';
import { MentionArea, MentionText } from '../Mentions.jsx';
import { clock, useInTime } from './shared.js';

// Enter sends; Shift+Enter is a new line, and Enter that ends the composition of a word belongs to the keyboard.
// defaultPrevented: the list of suggestions has taken it.
export const onEnter = fn => e => {
  if (e.key !== 'Enter' || e.shiftKey || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  fn();
};

export default function Message({ m, own, mark, conv, people, link, manage, onReply, onDelete, onSave, onQuote }) {
  const { t, time, lang, errText } = useI18n();
  const [edit, setEdit] = useState(null), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const inTime = useInTime(m.created_at, own ? conv.change_minutes : 0), canDelete = manage || (own && inTime);
  const save = async () => {
    const text = edit.trim();
    if (!text || busy) return;
    setBusy(true); setError(null);
    try { if (text !== m.text) await onSave(text); setEdit(null); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className={'msg' + (own ? ' own' : '') + (mark ? ' marked' : '')} data-id={m.id}>
      {m.reply && <button type="button" className="msg-quote" onClick={() => onQuote(m.reply.id)} aria-label={t('chat_quote', { name: m.reply.full_name })}>
        <strong><bdi>{m.reply.full_name}</bdi></strong><span dir="auto">{m.reply.deleted ? <em>{t('chat_deleted')}</em> : m.reply.text}</span></button>}
      {m.deleted ? <p className="msg-gone"><em>{t('chat_deleted')}</em></p> : edit !== null ? (
        <form className="msg-edit" onSubmit={e => { e.preventDefault(); save(); }}>
          <MentionArea label={t('chat_edit_label')} people={people} value={edit} onChange={setEdit} maxLength={4000} dir="auto" autoFocus onKeyDown={e => { onEnter(save)(e); if (e.key === 'Escape' && !e.defaultPrevented) setEdit(null); }} />
          {error && <p className="form-error" role="alert">{errText(error)}</p>}
          <div className="row"><button className="btn small primary" disabled={busy || !edit.trim()}>{t('save')}</button><button type="button" className="btn small" onClick={() => setEdit(null)}>{t('cancel')}</button></div>
        </form>
      ) : <p className="pre msg-text" dir="auto"><MentionText text={m.text} people={people} code={link.code} projectId={link.projectId} /></p>}
      <div className="msg-foot">
        <time dateTime={m.created_at} title={time(m.created_at)}>{clock(m.created_at, lang)}</time>
        {m.edited_at && !m.deleted && <span title={time(m.edited_at)}>{t('chat_edited')}</span>}
        {!m.deleted && !conv.closed && edit === null && <span className="msg-acts">
          <button type="button" className="link" onClick={() => onReply(m)}>{t('chat_reply')}</button>
          {own && inTime && <button type="button" className="link" onClick={() => { setError(null); setEdit(m.text); }}>{t('edit')}</button>}
          {canDelete && <button type="button" className="link" onClick={() => onDelete(m)}>{t('chat_delete')}</button>}
        </span>}
      </div>
    </div>
  );
}
