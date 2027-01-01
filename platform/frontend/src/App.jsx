import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useI18n } from './i18n/index.jsx';
import { useBranding } from './lib/branding.jsx';
import { useSession } from './lib/session.jsx';
import Shell from './components/Shell.jsx';
import Live from './lib/live.jsx';
import Admin from './pages/admin/Admin.jsx';
import Attendance from './pages/Attendance.jsx';
import Chat from './pages/Chat.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import { MyTasks, Notifications } from './pages/Mine.jsx';
import Profile, { ChangePassword } from './pages/Profile.jsx';
import Project from './pages/Project.jsx';
import Projects from './pages/Projects.jsx';
import Search from './pages/Search.jsx';
import SetPassword from './pages/SetPassword.jsx';
import SignIn from './pages/SignIn.jsx';

export default function App() {
  const { t, errText } = useI18n();
  const s = useSession(), brand = useBranding(), { pathname } = useLocation();
  if (s.stage === 'loading' || !brand.ready) return <p className="empty muted">{t('loading')}</p>;
  if (pathname === '/set-password') return <SetPassword />;
  if (s.stage === 'error') return <div className="empty" role="alert"><p>{errText(s.error)}</p><button className="btn" onClick={s.refresh}>{t('retry')}</button></div>;
  if (s.stage === 'signed_out' && s.forgot && pathname === '/forgot-password') return <ForgotPassword />;
  if (s.stage !== 'done') return <SignIn />;
  if (s.user.must_change_password) {
    return <main className="auth"><div className="card"><h1>{t('change_password')}</h1><p>{t('must_change')}</p><ChangePassword onDone={s.refresh} />
      <button className="link" onClick={s.signOut}>{t('sign_out')}</button></div></main>;
  }
  return (
    <>
      <Live userId={s.user.id} />
      <Shell>
        <Routes>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/projects/:id/*" element={<Project />} />
          {s.user.is_system_admin && <Route path="/admin/*" element={<Admin />} />}
          {['users', 'audit', 'calendar'].map(p => <Route key={p} path={'/' + p} element={<Navigate to={'/admin/' + p} replace />} />)}
          <Route path="/chat/*" element={<Chat />} />
          {s.user.attendance && (s.user.attendance.mine || s.user.attendance.team) && <Route path="/attendance/*" element={<Attendance />} />}
          <Route path="/search" element={<Search />} />
          <Route path="/my-tasks" element={<MyTasks />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/projects" replace />} />
        </Routes>
      </Shell>
    </>
  );
}
