// System administrators only: /api/system — status of the server, read only.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { systemStatus } from '../services/system.js';

const r = Router();
r.use(requireAdmin);

r.get('/', async (req, res) => res.json(await systemStatus()));

export default r;
