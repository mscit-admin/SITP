import { useI18n } from '../../i18n/index.jsx';

export default function Announcements() {
  const { t } = useI18n();
  return <div className="head"><h1>{t('adm_announcements')}</h1></div>;
}
