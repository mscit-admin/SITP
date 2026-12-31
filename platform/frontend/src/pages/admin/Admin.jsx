import { Link, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { useI18n } from '../../i18n/index.jsx';
import '../../styles/admin.css';
import Announcements from './Announcements.jsx';
import Audit from './Audit.jsx';
import Branding from './Branding.jsx';
import Calendar from './Calendar.jsx';
import Chat from './Chat.jsx';
import Permissions from './Permissions.jsx';
import Security from './Security.jsx';
import Sessions from './Sessions.jsx';
import System from './System.jsx';
import Users from './Users.jsx';

const SECTIONS = [
  ['people', [['users', Users], ['permissions', Permissions]]],
  ['platform', [['branding', Branding], ['chat', Chat], ['announcements', Announcements], ['calendar', Calendar]]],
  ['control', [['audit', Audit], ['security', Security], ['sessions', Sessions], ['system', System]]],
];

function Home() {
  const { t } = useI18n();
  return (
    <>
      <div className="head"><h1>{t('administration')}</h1></div>
      {SECTIONS.map(([group, pages]) => <section key={group} className="block"><h2>{t('adm_' + group)}</h2>
        <ul className="adm-cards">{pages.map(([p]) => <li key={p}><Link className="card" to={`/admin/${p}`}><strong>{t('adm_' + p)}</strong><span className="muted">{t(`adm_${p}_d`)}</span></Link></li>)}</ul></section>)}
    </>
  );
}

// System administrators only (App.jsx); the server checks every request again.
export default function Admin() {
  const { t } = useI18n();
  return (
    <div className="adm">
      <nav className="adm-menu" aria-label={t('administration')}>
        <NavLink to="/admin" end>{t('adm_home')}</NavLink>
        {SECTIONS.map(([group, pages]) => <div key={group}><p className="muted small">{t('adm_' + group)}</p>
          {pages.map(([p]) => <NavLink key={p} to={`/admin/${p}`}>{t('adm_' + p)}</NavLink>)}</div>)}
      </nav>
      <div className="adm-page">
        <Routes>
          <Route index element={<Home />} />
          {SECTIONS.flatMap(([, pages]) => pages.map(([p, Page]) => <Route key={p} path={p + '/*'} element={<Page />} />))}
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </div>
    </div>
  );
}
