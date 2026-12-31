import { useState } from 'react';
import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { useOverview } from '../../components/chat/shared.js';
import { Loaded, Tag } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import '../../styles/admin-chat.css';
import Channels from './chat/Channels.jsx';
import People from './chat/People.jsx';
import Rules from './chat/Rules.jsx';

const TABS = [['', 'cadm_rules', Rules], ['users', 'cadm_users', People], ['channels', 'cadm_channels', Channels]];
const NONE = { settings: {}, cells: {} };

// The administration of conversations, /admin/chat. It works while they are turned off.
export default function Chat() {
  const { t } = useI18n(), state = useOverview('/chat-admin/settings');
  const [edits, setEdits] = useState(NONE);                                  // kept here: they stay while another tab is open
  const unsaved = Object.keys({ ...edits.settings, ...edits.cells }).length > 0;
  return (
    <>
      <div className="head"><h1>{t('adm_chat')}</h1></div>
      <nav className="tabs cadm-tabs" aria-label={t('adm_chat')}>{TABS.map(([p, label]) => <NavLink key={p} to={'/admin/chat' + (p && '/' + p)} end>{t(label)}{!p && unsaved && <> <Tag kind="warn">{t('cadm_unsaved')}</Tag></>}</NavLink>)}</nav>
      <Loaded state={state}>{({ settings }) => (
        <>
          {!settings.enabled && <p className="notice" role="status">{t('cadm_is_off')}</p>}
          <Routes>
            {TABS.map(([p, , Tab]) => <Route key={p} {...(p ? { path: p } : { index: true })} element={<Tab settings={settings} reload={state.reload} edits={edits} setEdits={setEdits} />} />)}
            <Route path="groups" element={<Navigate to="/admin/chat/channels" replace />} />
            <Route path="*" element={<Navigate to="/admin/chat" replace />} />
          </Routes>
        </>
      )}</Loaded>
    </>
  );
}
