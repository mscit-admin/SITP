// System administrators only: /api/audit. The logs are read here, never changed.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { changesPage, exportCsv, filterOptions, signInsPage, weekSummary } from '../services/auditlog.js';
import { verifyLogs } from '../services/logchain.js';

const r = Router();
r.use(requireAdmin);
r.get('/', async (req, res) => res.json(await changesPage(req.query)));
r.get('/sign-ins', async (req, res) => res.json(await signInsPage(req.query)));
r.get('/export', (req, res) => exportCsv(req, res, 'audit_log'));
r.get('/sign-ins/export', (req, res) => exportCsv(req, res, 'auth_log'));
r.get('/options', async (req, res) => res.json(await filterOptions()));
r.get('/summary', async (req, res) => res.json(await weekSummary()));
r.get('/verify', async (req, res) => res.json(await verifyLogs()));

export default r;
