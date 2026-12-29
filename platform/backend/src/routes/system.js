// System administrators only: /api/system — status of the server.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';

const r = Router();
r.use(requireAdmin);

export default r;
