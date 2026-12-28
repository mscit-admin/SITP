import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { messages } from './messages.js';

const Ctx = createContext(null);
const KEY = 'pmp.lang';
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => (stored() === 'en' ? 'en' : 'ar'));
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title = messages[lang].app;
  }, [lang]);

  const value = useMemo(() => {
    const dict = messages[lang], locale = lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB';
    const t = (key, vars) => Object.entries(vars ?? {}).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), dict[key] ?? key);
    const field = f => dict['field_' + f] ?? dict[f] ?? f;
    return {
      lang, t, field,
      setLang: l => { const v = l === 'en' ? 'en' : 'ar'; try { localStorage.setItem(KEY, v); } catch { /* private mode */ } setLangState(v); },
      nm: (o, f = 'name') => o?.[`${f}_${lang}`] || o?.[`${f}_ar`] || '',
      errText: e => {
        const d = { ...e?.data };
        if (d.field) d.field = field(d.field);
        if (d.reasons) d.reasons = d.reasons.map(r => t('pw_' + r)).join(lang === 'ar' ? '، ' : ', ');
        return dict['err_' + e?.code] ? t('err_' + e.code, d) : t('err_generic', { code: e?.code ?? e?.message });
      },
      day: d => (d ? new Date(d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString(locale, { dateStyle: 'medium' }) : '—'),
      time: d => (d ? new Date(d).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '—'),
    };
  }, [lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useI18n = () => useContext(Ctx);
