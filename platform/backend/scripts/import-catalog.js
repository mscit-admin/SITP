// Creates a project from the catalogue of the previous system (departments → applications → functions):
//   npm run import-catalog -- ../../backend/src/db/seed/catalog.json ERP "منظومة ERP" "ERP system"
// The catalogue has Arabic function names only; they are used for both languages. Functions excluded
// there are imported as archived tasks.
// Structure only: progress, statuses and notes are not in that file. All or nothing.
import fs from 'node:fs';
import { migrate } from '../src/db/migrate.js';
import { pool, tx } from '../src/db/pool.js';

const [file, code, nameAr, nameEn] = process.argv.slice(2);
if (!nameEn) { console.error('usage: npm run import-catalog -- <catalog.json> <CODE> "<Arabic name>" "<English name>"'); process.exit(1); }
const cat = JSON.parse(fs.readFileSync(file, 'utf8'));
await migrate({ log: () => {} });
const n = await tx(async db => {
  const ins = async (sql, p) => (await db.query(sql + ' RETURNING id', p)).rows[0].id;
  const pid = await ins('INSERT INTO projects(code, name_ar, name_en, labels) VALUES ($1,$2,$3,$4)', [code.toUpperCase(), nameAr, nameEn,
    JSON.stringify({ group_ar: 'الإدارات', group_en: 'Departments', component_ar: 'التطبيقات', component_en: 'Applications', task_ar: 'الوظائف', task_en: 'Functions' })]);
  const groups = new Map(), comps = new Map();
  for (const d of cat.departments) groups.set(d.id, await ins('INSERT INTO groups(project_id, name_ar, name_en, sort) VALUES ($1,$2,$3,$4)', [pid, d.name_ar, d.name_en, d.sort ?? 0]));
  for (const a of cat.applications) comps.set(a.id, await ins('INSERT INTO components(project_id, group_id, name_ar, name_en, weight, sort) VALUES ($1,$2,$3,$4,$5,$6)', [pid, groups.get(a.department_id), a.name_ar, a.name_en, a.weight ?? 1, a.sort ?? 0]));
  for (const f of cat.functions) await ins('INSERT INTO tasks(project_id, component_id, title_ar, title_en, sort, archived_at) VALUES ($1,$2,$3,$4,$5,$6)', [pid, comps.get(f.app_id), f.name_ar, f.name_en || f.name_ar, f.sort ?? 0,
    f.enabled === false ? new Date() : null]);
  await db.query(`INSERT INTO audit_log(project_id, username, action, entity, entity_id, label) VALUES ($1, 'command line', 'import', 'project', $1, $2)`, [pid, nameAr]);
  return { groups: groups.size, components: comps.size, tasks: cat.functions.length, archived: cat.functions.filter(f => f.enabled === false).length };
});
console.log(`project ${code.toUpperCase()} created:`, n);
await pool.end();
