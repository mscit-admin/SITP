// /api/projects/:projectId/report — behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { query, tx } from '../db/pool.js';
import { need } from '../middleware/scope.js';
import { audit } from '../services/logs.js';
import { publicBranding } from '../services/branding.js';
import { APP } from '../services/mailtext.js';
import { CHOICES, reportOf, reportXlsx } from '../services/report.js';

const r = Router();

// ?tasks=none|late|open|all: which of the tasks the page lists
r.get('/report', need('report.export'), async (req, res) => {
  const d = await reportOf({ query }, req.scope.project), pick = Object.hasOwn(CHOICES, req.query.tasks) ? CHOICES[req.query.tasks] : CHOICES.none;
  res.json({ ...d, late: d.tasks.filter(CHOICES.late).length, tasks: d.tasks.filter(pick).map(({ description, ...t }) => t) });
});

r.get('/report.xlsx', need('report.export'), async (req, res) => {
  const { project, projectId } = req.scope, lang = req.query.lang === 'en' ? 'en' : 'ar';
  const d = await reportOf({ query }, project), file = reportXlsx(project, d, { lang, by: req.user.full_name, app: (await publicBranding())['name_' + lang] || APP[lang] });
  await tx(db => audit(db, req, { projectId, action: 'export', entity: 'report', entityId: projectId, label: project.name_ar, after: { rows: d.tasks.length } }));
  // the code of a project is letters, digits, - and _
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${project.code}-report-${d.schedule.today}.xlsx"`, 'X-Content-Type-Options': 'nosniff' });
  res.send(file);
});

export default r;
