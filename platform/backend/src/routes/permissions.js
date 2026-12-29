// System administrators only: /api/permissions — what each project role may do. Rules and limits: services/access.js.
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { byDefault, cell, DEFAULTS, NEEDS, PERMISSIONS, permissionsOf, ROLES } from '../services/access.js';
import { saveSettings } from '../services/settings.js';
import { bad, bool, parse } from '../utils/http.js';

const r = Router();
r.use(requireAdmin);

async function matrix() {
  const now = Object.fromEntries(await Promise.all(ROLES.map(async role => [role, await permissionsOf(role)])));
  return { roles: ROLES, permissions: PERMISSIONS.map(key => ({ key, needs: NEEDS[key] ?? null,
    cells: Object.fromEntries(ROLES.map(role => [role, { value: now[role].includes(key), default: byDefault(role, key), fixed: !(cell(role, key) in DEFAULTS) }])) })) };
}
r.get('/', async (req, res) => res.json(await matrix()));

const fixed = (v, field) => { throw bad('permission_fixed', { field }); };
const SPEC = Object.fromEntries(ROLES.flatMap(role => PERMISSIONS.map(p => [cell(role, p), cell(role, p) in DEFAULTS ? bool : fixed])));
// Checked on the merged value, under its lock: two administrators cannot leave a permission without what it needs.
const checkNeeds = async db => {
  const set = { ...DEFAULTS, ...(await db.query(`SELECT value FROM app_settings WHERE key = 'permissions'`)).rows[0].value };
  for (const role of ROLES) for (const [p, need] of Object.entries(NEEDS)) {
    if (set[cell(role, p)] && !set[cell(role, need)]) throw bad('permission_needs', { field: cell(role, p), needs: need });
  }
};

// { "member:task.approve": true, … }: only the cells that change
r.patch('/', async (req, res) => {
  await saveSettings(req, 'permissions', DEFAULTS, parse(req.body, SPEC), { inTx: checkNeeds });
  res.json(await matrix());
});
r.post('/restore-defaults', async (req, res) => {
  await saveSettings(req, 'permissions', DEFAULTS, DEFAULTS);
  res.json(await matrix());
});

export default r;
