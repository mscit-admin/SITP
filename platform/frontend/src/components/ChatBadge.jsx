import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useLive } from '../lib/live.jsx';
import { count, useSoon } from './chat/shared.js';

// Number of unread messages, beside the link to the conversations: read at every signal and, in case one is missed,
// every two minutes.
export default function ChatBadge() {
  const { t } = useI18n(), [n, setN] = useState(0);
  const read = useSoon(() => api.get('/chat/unread').then(r => setN(r.unread), () => {}));
  useLive('chat', read);
  useLive('sync', read);
  useEffect(() => {
    read();
    const id = setInterval(() => { if (!document.hidden) read(); }, 120_000);
    return () => clearInterval(id);
  }, [read]);
  return n > 0 && <> <span className="count num" aria-label={t('chat_unread', { n: count(n) })}>{count(n)}</span></>;
}
