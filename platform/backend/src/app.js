import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { config } from './config.js';
import { query } from './db/pool.js';
import { requireAuth, sessionMiddleware } from './middleware/auth.js';
import { accessLog, apiLimiter, csrfGuard, errorHandler, jsonBody } from './middleware/common.js';
import announcements from './routes/announcements.js';
import attendance from './routes/attendance.js';
import auditRoutes from './routes/audit.js';
import auth from './routes/auth.js';
import backups from './routes/backups.js';
import branding from './routes/branding.js';
import calendar from './routes/calendar.js';
import chat from './routes/chat.js';
import chatAdmin from './routes/chatadmin.js';
import dashboard from './routes/dashboard.js';
import email from './routes/email.js';
import me from './routes/me.js';
import permissions from './routes/permissions.js';
import projects from './routes/projects.js';
import search from './routes/search.js';
import security from './routes/security.js';
import system from './routes/system.js';
import userImport from './routes/userimport.js';
import users from './routes/users.js';
import { seenMiddleware } from './services/attendance.js';
import { notFound } from './utils/http.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.security.trustProxy);
  app.use(helmet({
    strictTransportSecurity: false,                     // sent by nginx
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", 'data:'], frameAncestors: ["'none'"], upgradeInsecureRequests: config.session.secure ? [] : null } },
  }));

  app.get('/api/health', async (req, res) => {
    const ok = await query('SELECT 1').then(() => true, () => false);
    res.status(ok ? 200 : 503).json({ ok });
  });

  const api = express.Router();
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(accessLog, jsonBody, cookieParser(), sessionMiddleware, apiLimiter, csrfGuard, seenMiddleware);
  api.use('/auth', auth);
  api.use('/branding', branding);
  api.use(requireAuth);                                 // everything below needs a complete sign-in
  api.use('/projects', projects);
  api.use('/dashboard', dashboard);
  api.use('/me', me);
  api.use('/search', search);
  api.use('/chat', chat);
  api.use('/chat-admin', chatAdmin);
  api.use('/calendar', calendar);
  api.use('/users/import', userImport);
  api.use('/users', users);
  api.use('/audit', auditRoutes);
  api.use('/permissions', permissions);
  api.use('/security', security);
  api.use('/email', email);
  api.use('/backups', backups);
  api.use('/system', system);
  api.use('/announcements', announcements);
  api.use('/attendance', attendance);
  api.use(() => { throw notFound(); });
  app.use('/api', api);

  if (config.staticDir) {
    const root = path.resolve(config.staticDir);
    app.use(express.static(root, { index: false }));
    app.get(/^\/(?!api\/)/, (req, res) => res.sendFile('index.html', { root }));
  }
  app.use(errorHandler);
  return app;
}
