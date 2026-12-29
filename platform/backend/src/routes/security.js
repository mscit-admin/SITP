// System administrators only: /api/security — security policy and active sessions.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';

const r = Router();
r.use(requireAdmin);

export default r;
