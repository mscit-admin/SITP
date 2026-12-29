import { useI18n } from '../../i18n/index.jsx';

export default function Sessions() {
  const { t } = useI18n();
  return <div className="head"><h1>{t('adm_sessions')}</h1></div>;
}
