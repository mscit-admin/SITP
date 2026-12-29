import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useI18n } from './i18n/index.jsx';
import { api } from './lib/api.js';
import { useSession } from './lib/session.jsx';
import AuditPage from './pages/Audit.jsx';
import CalendarPage from './pages/Calendar.jsx';
import { MyTasks, Notifications } from './pages/Mine.jsx';
import Profile, { ChangePassword } from './pages/Profile.jsx';
import Project from './pages/Project.jsx';
import Projects from './pages/Projects.jsx';
import SignIn from './pages/SignIn.jsx';
import Users from './pages/Users.jsx';

export function LangButton({ save = false }) {
  const { t, lang, setLang } = useI18n();
  const next = lang === 'ar' ? 'en' : 'ar';
  return <button className="link" lang={next} onClick={() => { setLang(next); if (save) api.put('/auth/language', { language: next }).catch(() => {}); }}>{t('other_lang')}</button>;
}

// Number of unread notifications: read at every page change and every two minutes.
function Bell() {
  const { t } = useI18n(), { pathname } = useLocation(), [n, setN] = useState(0);
  useEffect(() => {
    const read = () => api.get('/me/notifications/count').then(r => setN(r.unread), () => {});
    read();
    const id = setInterval(() => { if (!document.hidden) read(); }, 120_000);
    window.addEventListener('pmp:read', read);
    return () => { clearInterval(id); window.removeEventListener('pmp:read', read); };
  }, [pathname]);
  return <NavLink to="/notifications">{t('notifications')}{n > 0 && <> <span className="count num" aria-label={t('unread_n', { n })}>{n > 99 ? '99+' : n}</span></>}</NavLink>;
}

export default function App() {
  const { t, errText } = useI18n();
  const s = useSession();
  if (s.stage === 'loading') return <p className="empty muted">{t('loading')}</p>;
  if (s.stage === 'error') return <div className="empty" role="alert"><p>{errText(s.error)}</p><button className="btn" onClick={s.refresh}>{t('retry')}</button></div>;
  if (s.stage !== 'done') return <SignIn />;
  if (s.user.must_change_password) {
    return <main className="auth"><div className="card"><h1>{t('change_password')}</h1><p>{t('must_change')}</p><ChangePassword onDone={s.refresh} />
      <button className="link" onClick={s.signOut}>{t('sign_out')}</button></div></main>;
  }
  return (
    <>
      <header className="top">
        <NavLink to="/projects" className="brand">{t('app')}</NavLink>
        <nav aria-label={t('main_menu')}>
          <NavLink to="/projects">{t('projects')}</NavLink>
          <NavLink to="/my-tasks">{t('my_tasks')}</NavLink>
          {s.user.is_system_admin && <><NavLink to="/users">{t('users')}</NavLink><NavLink to="/calendar">{t('work_calendar')}</NavLink><NavLink to="/audit">{t('audit')}</NavLink></>}
        </nav>
        <div className="top-end">
          <Bell />
          <LangButton save />
          <NavLink to="/profile">{s.user.full_name}</NavLink>
          <button className="link" onClick={s.signOut}>{t('sign_out')}</button>
        </div>
      </header>
      <main className="page">
        <Routes>
          <Route path="/projects" element={<Projects />} />
          <Route path="/projects/:id/*" element={<Project />} />
          {s.user.is_system_admin && <Route path="/users" element={<Users />} />}
          {s.user.is_system_admin && <Route path="/audit" element={<AuditPage />} />}
          {s.user.is_system_admin && <Route path="/calendar" element={<CalendarPage />} />}
          <Route path="/my-tasks" element={<MyTasks />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/projects" replace />} />
        </Routes>
      </main>
    </>
  );
}
