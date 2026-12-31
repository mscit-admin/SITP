import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/index.jsx';
import { MentionArea } from '../Mentions.jsx';
import { onEnter } from './Message.jsx';
import { getDraft, setDraft } from './shared.js';

// The text stays in the box until the server has taken the message. `reply` is set from outside: { m } for each click.
export default function Composer({ draftKey, name, people, reply, onSend }) {
  const { t, errText } = useI18n();
  const [d, setD] = useState(() => getDraft(draftKey)), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const box = useRef(null), now = useRef(d);
  const put = next => { now.current = next; setDraft(draftKey, next); setD(next); };
  const focus = () => box.current?.querySelector('textarea')?.focus();
  useEffect(() => { if (reply) { put({ ...now.current, reply: { id: reply.m.id, full_name: reply.m.full_name, text: reply.m.text.slice(0, 200) } }); focus(); } }, [reply]);   // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    const sent = now.current, text = sent.text.trim();
    if (!text || busy) return;
    setBusy(true); setError(null);
    try {
      await onSend({ text, ...(sent.reply ? { reply_to: sent.reply.id } : {}) });
      // what was typed while it was on its way stays; the reader may be in another conversation by now
      const left = getDraft(draftKey);
      put(left.text === sent.text ? { text: '', reply: null } : { ...left, reply: left.reply === sent.reply ? null : left.reply });
    } catch (e) { setError(e); } finally { setBusy(false); focus(); }
  };
  return (
    <form className="chat-write" ref={box} onSubmit={e => { e.preventDefault(); send(); }}>
      {error && <p className="form-error" role="alert">{t('chat_not_sent', { why: errText(error) })}</p>}
      {d.reply && <div className="chat-replying"><div><strong>{t('chat_reply_to', { name: '\u2068' + d.reply.full_name + '\u2069' })}</strong><span dir="auto">{d.reply.text}</span></div>
        <button type="button" className="btn small" onClick={() => { put({ ...now.current, reply: null }); focus(); }}>{t('chat_reply_cancel')}</button></div>}
      <div className="chat-box">
        <MentionArea label={t('chat_write_to', { name })} placeholder={t('chat_write')} people={people} rows={2} maxLength={4000} dir="auto" value={d.text} onChange={text => put({ ...now.current, text })} onKeyDown={onEnter(send)} />
        <button className="btn primary" disabled={busy || !d.text.trim()}>{t('chat_send')}</button>
      </div>
      <small className="muted chat-keys">{t('chat_keys')}</small>
    </form>
  );
}
