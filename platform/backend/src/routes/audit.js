// System administrators only: /api/audit.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { auditPage } from '../services/auditlog.js';
import { verifyLogs } from '../services/logchain.js';

const r = Router();
r.use(requireAdmin);
r.get('/', async (req, res) => res.json(await auditPage(req.query)));
r.get('/verify', async (req, res) => res.json(await verifyLogs()));

export default r;
