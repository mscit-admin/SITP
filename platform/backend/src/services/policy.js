// The security policy: app_settings key `security`, over the values of /etc/pmp/pmp.env.
import { config } from '../config.js';
import { getSettings } from './settings.js';

export const KEY = 'security';
export const DEFAULTS = {
  mfa_mode: config.mfa.mode, session_hours: config.session.ttlHours, idle_minutes: config.session.idleMinutes,
  max_failed_logins: config.security.maxFailedLogins, lock_minutes: config.security.lockMinutes, password_min: 10, password_min_admin: 12,
};
export const policy = () => getSettings(KEY, DEFAULTS);

export const MFA_MODES = ['optional', 'admins', 'required'];   // from loose to strict
// What the page may set (a value from the environment file is used as it is). looser: the direction that weakens the rule.
export const LIMITS = {
  session_hours: { min: 1, max: 168, looser: 1 }, idle_minutes: { min: 5, max: 1440, looser: 1 },
  max_failed_logins: { min: 3, max: 20, looser: 1 }, lock_minutes: { min: 5, max: 1440, looser: -1 },
  password_min: { min: 10, max: 32, looser: -1 }, password_min_admin: { min: 12, max: 32, looser: -1 },
};
export const stricterMfa = (a, b) => MFA_MODES.indexOf(b.mfa_mode) > MFA_MODES.indexOf(a.mfa_mode);
export const isLooser = (a, b) => stricterMfa(b, a) || Object.entries(LIMITS).some(([k, l]) => (b[k] - a[k]) * l.looser > 0);

export const mfaRequired = (p, u) => p.mfa_mode === 'required' || (p.mfa_mode === 'admins' && u.is_system_admin);
export const passwordMin = (p, admin) => (admin ? p.password_min_admin : p.password_min);
