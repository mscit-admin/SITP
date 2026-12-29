// System administrators only: /api/permissions — what each project role may do.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';

const r = Router();
r.use(requireAdmin);

export default r;
