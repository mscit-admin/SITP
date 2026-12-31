import dotenv from 'dotenv';

dotenv.config({ path: process.env.PMP_ENV_FILE || '.env', quiet: true });

const env = process.env;
const int = (k, d) => { const n = Number.parseInt(env[k] ?? '', 10); return Number.isFinite(n) ? n : d; };

export const config = {
  env: env.NODE_ENV || 'development',
  host: env.HOST || '127.0.0.1',
  port: int('PORT', 3100),
  appSecret: env.APP_SECRET || '',
  databaseUrl: env.DATABASE_URL || '',          // empty: node-postgres reads the PG* variables itself
  poolMax: int('PGPOOL_MAX', 10),
  session: {
    ttlHours: int('SESSION_TTL_HOURS', 12),
    idleMinutes: int('SESSION_IDLE_MINUTES', 60),
    secure: env.COOKIE_SECURE !== 'false',
  },
  mfa: { mode: env.MFA_MODE || 'admins', issuer: env.MFA_ISSUER || 'PMP' },
  security: {
    maxFailedLogins: int('MAX_FAILED_LOGINS', 5),
    lockMinutes: int('LOCK_MINUTES', 15),
    loginIpRateLimit: int('LOGIN_IP_RATE_LIMIT', 300),
    apiRateLimit: int('API_RATE_LIMIT', 600),
    bcryptRounds: int('BCRYPT_ROUNDS', 12),
    trustProxy: env.TRUST_PROXY || 'loopback',
  },
  timeZone: env.TIME_ZONE || 'Africa/Tripoli',
  logLevel: env.LOG_LEVEL || 'info',
  staticDir: env.STATIC_DIR || '',
  // STATE_DIRECTORY comes from systemd (StateDirectory in deploy/pmp.service)
  backupDir: env.BACKUP_DIR || (env.STATE_DIRECTORY ? env.STATE_DIRECTORY.split(':')[0] + '/backups' : ''),
};

// Refuses to start with a configuration that would be insecure.
export function assertConfig(c = config) {
  const s = c.appSecret;
  if (s.length < 32 || new Set(s).size < 10 || /change-?me|placeholder/i.test(s)) {
    throw new Error('APP_SECRET is missing or weak. Generate one with: openssl rand -base64 48');
  }
  if (!['optional', 'admins', 'required'].includes(c.mfa.mode)) throw new Error('MFA_MODE must be optional, admins or required');
  try { new Intl.DateTimeFormat('en', { timeZone: c.timeZone }); } catch { throw new Error(`TIME_ZONE is not a known time zone: ${c.timeZone}`); }
  if (c.env === 'production') {
    if (!c.session.secure) throw new Error('COOKIE_SECURE=false is not allowed with NODE_ENV=production');
    if (c.security.bcryptRounds < 10) throw new Error('BCRYPT_ROUNDS must be at least 10 in production');
  }
}
