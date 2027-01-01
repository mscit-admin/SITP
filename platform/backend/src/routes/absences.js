// /api/projects/:projectId/absences — behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { query } from '../db/pool.js';
import { need } from '../middleware/scope.js';
import { absencesIn } from '../services/leave.js';

const r = Router();
// Who of the project is away or will be, and until when. Not why: the type stays with those who decide.
r.get('/absences', need('task.view'), async (req, res) => res.json({ absences: await absencesIn({ query }, req.scope.projectId) }));

export default r;
