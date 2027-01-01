// /api/dashboard — the projects of the signed-in person side by side. Which ones: projectsWith() in services/access.js.
import { Router } from 'express';
import { dashboardOf } from '../services/dashboard.js';

const r = Router();
r.get('/', async (req, res) => res.json(await dashboardOf(req.user)));
export default r;
