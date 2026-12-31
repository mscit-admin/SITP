import { useI18n } from '../../i18n/index.jsx';

export default function Chat() {
  const { t } = useI18n();
  return <div className="head"><h1>{t('adm_chat')}</h1></div>;
}
