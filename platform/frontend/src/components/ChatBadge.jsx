import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useLive } from '../lib/live.jsx';
import { count, useSoon } from './chat/shared.js';
import Icon from './Icon.jsx';

// The link to the conversations, for those who take part in them, with the number of unread messages: read at every signal and, in case one is missed,
// every two minutes.
export default function ChatBadge() {
  const { t } = useI18n(), [{ n, open }, set] = useState({ n: 0, open: false });
  const read = useSoon(() => api.get('/chat/unread').then(r => set({ n: r.unread, open: r.open }), () => {}));
  useLive('chat', read);
  useLive('sync', read);
  useEffect(() => {
    read();
    const id = setInterval(() => { if (!document.hidden) read(); }, 120_000);
    return () => clearInterval(id);
  }, [read]);
  return open && <li><NavLink to="/chat" title={t('chat')}><Icon name="chat" /><span>{t('chat')}</span>{n > 0 && <> <span className="count num" aria-label={t('chat_unread', { n: count(n) })}>{count(n)}</span></>}</NavLink></li>;
}
