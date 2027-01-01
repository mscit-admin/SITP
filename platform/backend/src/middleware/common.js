import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { logAuth, logger } from '../services/logs.js';
import { HttpError, forbidden, stripBidi } from '../utils/http.js';

// JSON only, 100 kB. Passwords are compared byte for byte, so they are the only text left untouched.
const RAW = new Set(['password', 'current_password', 'new_password', 'smtp_password']);
const parser = express.json({ limit: '100kb', reviver: (k, v) => (typeof v === 'string' && !RAW.has(k) ? stripBidi(v) : v) });
export function jsonBody(req, res, next) {
  const len = req.headers['content-length'];
  const hasBody = req.headers['transfer-encoding'] !== undefined || (len !== undefined && len !== '0');
  if (hasBody && !req.is('application/json')) throw new HttpError(415, 'unsupported_media_type');
  parser(req, res, next);
}

// On top of SameSite=strict cookies: a changing request must carry a header no cross-site form can send.
export function csrfGuard(req, res, next) {
  if (!['GET', 'HEAD'].includes(req.method) && req.get('x-requested-with') !== 'pmp') throw new HttpError(403, 'csrf_rejected');
  next();
}

const limiter = (windowMs, limit, keyGenerator, error) => rateLimit({
  windowMs, limit, keyGenerator, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error, retry_after: Math.max(1, Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000)) }),
});
// Every endpoint that checks a password or code. The per-account pause (services/lockout.js) is the main defence.
export const authLimiter = limiter(15 * 60_000, config.security.loginIpRateLimit, req => ipKeyGenerator(req.ip), 'too_many_attempts');
// Per signed-in user, so an office behind one address is not one bucket. Mounted after sessionMiddleware.
export const apiLimiter = limiter(60_000, config.security.apiRateLimit,
  req => (req.user ? 'u:' + req.user.id : ipKeyGenerator(req.ip)), 'too_many_requests');

// Every pause while typing may be a search. A fifth of all requests: 120 a minute unless it is set otherwise.
export const searchLimiter = limiter(60_000, Math.ceil(config.security.apiRateLimit / 5), req => 'u:' + req.user.id, 'too_many_requests');

export function accessLog(req, res, next) {
  const t0 = performance.now();
  res.on('finish', () => logger.info({ method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode,
    ms: Math.round(performance.now() - t0), user: req.user?.username, ip: req.ip }, 'request'));
  next();
}

const PG_CONFLICTS = { users_username_key: 'username_taken', users_email_key: 'email_taken', users_employee_no_key: 'employee_no_taken', projects_code_key: 'code_taken',
  project_members_pkey: 'already_member' };

// eslint-disable-next-line no-unused-vars
export async function errorHandler(err, req, res, next) {
  if (res.headersSent) return res.destroy();
  if (err?.code === '23505' && Object.hasOwn(PG_CONFLICTS, err.constraint)) err = new HttpError(409, PG_CONFLICTS[err.constraint]);
  if (err instanceof HttpError) {
    if (err.status === 403 && req.user) {
      await logAuth(req, { user: req.user, event: 'access_denied', success: false,
        detail: { method: req.method, path: req.originalUrl.split('?')[0].slice(0, 200), code: err.code, ...err.extra } })
        .catch(e => logger.error({ err: e.message }, 'auth_log write failed'));
    }
    return res.status(err.status).json({ error: err.code, ...err.extra });
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
  if (err?.type && err.status >= 400 && err.status < 500) return res.status(400).json({ error: 'invalid_request' });
  logger.error({ err: err?.message, stack: err?.stack, path: req.originalUrl.split('?')[0] }, 'request failed');
  res.status(500).json({ error: 'server_error' });
}
