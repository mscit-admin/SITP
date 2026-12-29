import { useI18n } from '../../i18n/index.jsx';

export default function Permissions() {
  const { t } = useI18n();
  return <div className="head"><h1>{t('adm_permissions')}</h1></div>;
}
