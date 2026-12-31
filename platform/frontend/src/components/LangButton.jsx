import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';

export function LangButton({ save = false }) {
  const { t, lang, setLang } = useI18n();
  const next = lang === 'ar' ? 'en' : 'ar';
  return <button type="button" className="link" lang={next} onClick={() => { setLang(next); if (save) api.put('/auth/language', { language: next }).catch(() => {}); }}>{t('other_lang')}</button>;
}
