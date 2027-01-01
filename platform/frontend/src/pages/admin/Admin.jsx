import Icon from '../../components/Icon.jsx';
import { usePlace } from '../../components/Shell.jsx';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { useI18n } from '../../i18n/index.jsx';
import '../../styles/admin.css';
import Announcements from './Announcements.jsx';
import Attendance from './Attendance.jsx';
import Audit from './Audit.jsx';
import Backups from './Backups.jsx';
import Branding from './Branding.jsx';
import Calendar from './Calendar.jsx';
import Chat from './Chat.jsx';
import Email from './Email.jsx';
import Permissions from './Permissions.jsx';
import Security from './Security.jsx';
import Sessions from './Sessions.jsx';
import System from './System.jsx';
import Users from './Users.jsx';

const SECTIONS = [
  ['people', [['users', Users], ['permissions', Permissions], ['attendance', Attendance]]],
  ['platform', [['branding', Branding], ['chat', Chat], ['email', Email], ['announcements', Announcements], ['calendar', Calendar]]],
  ['control', [['audit', Audit], ['security', Security], ['sessions', Sessions], ['backups', Backups], ['system', System]]],
];

function Home() {
  const { t } = useI18n();
  return (
    <>
      <div className="head"><h1>{t('administration')}</h1></div>
      {SECTIONS.map(([group, pages]) => <section key={group} className="block"><h2>{t('adm_' + group)}</h2>
        <ul className="adm-cards">{pages.map(([p]) => <li key={p}><Link className="card" to={`/admin/${p}`}><Icon name={p} /><strong>{t('adm_' + p)}</strong><span className="muted">{t(`adm_${p}_d`)}</span></Link></li>)}</ul></section>)}
    </>
  );
}

// System administrators only (App.jsx); the server checks every request again.
export default function Admin() {
  const { t, lang } = useI18n();
  usePlace('admin' + lang, { title: t('administration'), to: '/admin', groups: [{ items: [{ to: '/admin', label: t('adm_home'), icon: 'overview', end: true }] },
    ...SECTIONS.map(([group, pages]) => ({ label: t('adm_' + group), items: pages.map(([p]) => ({ to: `/admin/${p}`, label: t('adm_' + p), icon: p })) }))] });
  return (
    <div className="adm-page">
      <Routes>
        <Route index element={<Home />} />
        {SECTIONS.flatMap(([, pages]) => pages.map(([p, Page]) => <Route key={p} path={p + '/*'} element={<Page />} />))}
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </div>
  );
}
