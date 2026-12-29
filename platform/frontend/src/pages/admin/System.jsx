import { useI18n } from '../../i18n/index.jsx';

export default function System() {
  const { t } = useI18n();
  return <div className="head"><h1>{t('adm_system')}</h1></div>;
}
