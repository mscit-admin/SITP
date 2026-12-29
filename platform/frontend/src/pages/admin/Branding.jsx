import { useI18n } from '../../i18n/index.jsx';

export default function Branding() {
  const { t } = useI18n();
  return <div className="head"><h1>{t('adm_branding')}</h1></div>;
}
