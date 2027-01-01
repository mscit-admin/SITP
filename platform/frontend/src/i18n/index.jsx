import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useBranding } from '../lib/branding.jsx';
import * as adminAudit from './admin/audit.js';
import * as adminChat from './admin/chat.js';
import * as adminBackups from './admin/backups.js';
import * as adminBranding from './admin/branding.js';
import * as adminEmail from './admin/email.js';
import * as adminForgot from './admin/forgot.js';
import * as adminImport from './admin/import.js';
import * as adminInvite from './admin/invite.js';
import * as adminOffsite from './admin/offsite.js';
import * as adminSecurity from './admin/security.js';
import * as adminShell from './admin/shell.js';
import * as adminSystem from './admin/system.js';
import * as adminUsers from './admin/users.js';
import { messages as base } from './messages.js';
import * as talkChat from './talk/chat.js';
import * as talkSearch from './talk/search.js';
import * as talkWatch from './talk/watch.js';
import * as taskAttendance from './task/attendance.js';
import * as taskApprovals from './task/approvals.js';
import * as taskCopy from './task/copy.js';
import * as taskCritical from './task/critical.js';
import * as taskDashboard from './task/dashboard.js';
import * as taskGanttDrag from './task/ganttdrag.js';
import * as taskReport from './task/report.js';
import * as taskDetail from './task/detail.js';
import * as taskFields from './task/fields.js';
import * as taskFilters from './task/filters.js';
import * as taskFiles from './task/files.js';
import * as taskWorkingDays from './task/workingdays.js';

const parts = [adminShell, adminUsers, adminBranding, adminAudit, adminSecurity, adminSystem, adminChat, adminEmail, adminForgot, adminBackups, taskFields, taskDetail, taskFiles, taskReport, taskDashboard, talkChat, talkWatch, taskCritical, adminImport, adminOffsite, adminInvite, taskApprovals, taskFilters, talkSearch, taskGanttDrag, taskCopy, taskWorkingDays, taskAttendance];
const messages = { ar: Object.assign({}, base.ar, ...parts.map(p => p.ar)), en: Object.assign({}, base.en, ...parts.map(p => p.en)) };

export const builtIn = (lang, key = 'app') => messages[lang][key];        // before the changes of the branding page

const Ctx = createContext(null);
const KEY = 'pmp.lang';
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => (stored() === 'en' ? 'en' : 'ar'));
  const brand = useBranding(), app = brand['name_' + lang] || builtIn(lang);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);
  useEffect(() => { if (brand.ready) document.title = app; }, [app, brand.ready]);

  const value = useMemo(() => {
    const dict = { ...messages[lang], app }, locale = lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB';
    const t = (key, vars) => Object.entries(vars ?? {}).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, () => String(v)), dict[key] ?? key);
    const field = f => dict['field_' + f] ?? dict[f] ?? f;
    return {
      lang, t, field,
      setLang: l => { const v = l === 'en' ? 'en' : 'ar'; try { localStorage.setItem(KEY, v); } catch { /* private mode */ } setLangState(v); },
      nm: (o, f = 'name') => o?.[`${f}_${lang}`] || o?.[`${f}_ar`] || '',
      errText: e => {
        const d = { ...e?.data };
        if (d.field) d.field = field(d.field);
        if (d.reasons) d.reasons = d.reasons.map(r => t('pw_' + r)).join(lang === 'ar' ? '، ' : ', ');
        if (e?.code === 'forbidden' && d.reason && dict['err_' + d.reason]) return t('err_' + d.reason);
        return dict['err_' + e?.code] ? t('err_' + e.code, d) : t('err_generic', { code: e?.code ?? e?.message });
      },
      weekday: n => new Date(2023, 0, 1 + n).toLocaleDateString(locale, { weekday: 'long' }),       // 0 = Sunday
      shortDay: (d, year) => new Date(d + 'T00:00:00').toLocaleDateString(locale, year ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }),
      day: d => (d ? new Date(d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString(locale, { dateStyle: 'medium' }) : '—'),
      time: d => (d ? new Date(d).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '—'),
    };
  }, [lang, app]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useI18n = () => useContext(Ctx);
