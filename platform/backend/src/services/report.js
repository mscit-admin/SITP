// The report of one project: one set of figures, the same as on its pages, for the page that is printed and for Excel.
import { scheduleOf, listTasks, statusCounts, trees } from './structure.js';
import { workbook } from './xlsx.js';

const round = n => Math.round(n * 10) / 10;

export async function reportOf(db, project) {
  const schedule = await scheduleOf(db, project), tree = (await trees(db, [project.id])).get(project.id);
  const { tasks } = await listTasks(db, project.id, { limit: 100_000, offset: 0 }), numbers = new Map(tasks.map(t => [t.id, t.number]));
  const group = new Map(tree.groups.flatMap(g => g.components.map(c => [c.id, g])));
  const rows = tasks.map(t => ({ id: t.id, number: t.number, title_ar: t.title_ar, title_en: t.title_en, description: t.description, group_ar: group.get(t.component_id).name_ar, group_en: group.get(t.component_id).name_en, component_id: t.component_id,
    component_ar: t.component_ar, component_en: t.component_en, type: t.type, priority: t.priority, labels: t.labels.map(l => l.name), assignee_id: t.assignee_id, assignee: t.assignee_name, percent: t.percent, weight: t.weight,
    planned_start: t.planned_start, planned_due: t.planned_due, actual_start: t.actual_start, actual_done: t.actual_done, effort_hours: t.effort_hours, test_status: t.test_status, review_status: t.review_status,
    depends_on: t.depends_on.map(d => numbers.get(d.id)).filter(Boolean), notes: t.notes, schedule: t.schedule }));
  return { schedule, tree, people: peopleOf(rows), tasks: rows, test_counts: await statusCounts(db, project.id) };
}

// tasks: [{ assignee_id, assignee, percent, effort_hours, schedule }] → one row for each assignee, the most open tasks first, those without one last
export const peopleOf = tasks => [...Map.groupBy(tasks, t => t.assignee_id)].map(([id, list]) => {
  const n = s => list.filter(t => t.schedule.state === s).length, open = list.filter(t => t.percent < 100);
  return { id, name: list[0].assignee, tasks: list.length, done: list.length - open.length, open: open.length, overdue: n('overdue'), at_risk: n('at_risk'),
    hours_left: open.some(t => t.effort_hours !== null) ? round(open.reduce((a, t) => a + (t.effort_hours ?? 0) * (1 - t.percent / 100), 0)) : null };
}).sort((a, b) => (a.id === null) - (b.id === null) || b.open - a.open || (a.name ?? '').localeCompare(b.name ?? ''));

export const CHOICES = { none: () => false, late: t => ['overdue', 'at_risk'].includes(t.schedule.state), open: t => t.percent < 100, all: () => true };

// ---- Excel ----
const TEXT = {
  ar: {
    summary: 'الملخص', structure: 'الهيكل', tasks: 'المهام', milestones: 'المعالم', people: 'الأشخاص', curve: 'منحنى الإنجاز', report: 'تقرير المشروع', made: 'أُعد في', by: 'أعدّه', code: 'الرمز', status: 'الحالة', start: 'تاريخ البدء', due: 'الاستحقاق',
    pct: 'الإنجاز', planned: 'المخطط حتى الآن', gap: 'الفرق عن المخطط (نقطة)', forecast: 'موعد الإنجاز المتوقع', forecast_late: 'أيام العمل بعد الموعد', done_n: 'المهام المكتملة', tasks_n: 'كل المهام', hours: 'الجهد المقدّر (ساعات)', hours_left: 'الجهد المتبقي (ساعات)', undated: 'مهام بلا موعد خاص بها',
    group: 'المجموعة', component: 'المكوّن', task: 'المهمة', level: 'المستوى', name: 'الاسم', weight: 'الوزن', key: 'الرقم', type: 'النوع', priority: 'الأولوية', labels: 'الوسوم', assignee: 'المسؤول', planned_start: 'البدء المخطط', actual_start: 'البدء الفعلي', actual_done: 'الإنجاز الفعلي',
    state: 'حالة الموعد', late: 'أيام التأخر', remaining: 'الأيام المتبقية', test: 'حالة الاختبار', review: 'حالة المراجعة', depends: 'تعتمد على', notes: 'الملاحظات', description: 'الوصف', done_date: 'تاريخ التحقق', open_n: 'المفتوحة', overdue_n: 'المتأخرة', risk_n: 'المعرّضة للتأخر', nobody: 'بلا مسؤول', date: 'التاريخ', actual: 'الفعلي', plan: 'المخطط',
    st: { planning: 'تخطيط', active: 'نشط', on_hold: 'متوقف', done: 'مكتمل', archived: 'مؤرشف' }, s: { overdue: 'متأخرة', at_risk: 'معرّضة للتأخر', on_track: 'في موعدها', no_date: 'بلا موعد', done: 'مكتملة' }, m: { done: 'تحقّق', overdue: 'متأخر', due_soon: 'يقترب', upcoming: 'قادم' },
    t: { not_tested: 'لم يُختبر', passed: 'نجح', failed: 'فشل', retest: 'إعادة اختبار' }, r: { not_reviewed: 'لم تُراجع', in_review: 'قيد المراجعة', changes_requested: 'مطلوب تعديل', approved: 'معتمدة' },
    ty: { task: 'مهمة', feature: 'ميزة', bug: 'خطأ', improvement: 'تحسين' }, p: { urgent: 'عاجلة', high: 'عالية', normal: 'عادية', low: 'منخفضة' },
  },
  en: {
    summary: 'Summary', structure: 'Structure', tasks: 'Tasks', milestones: 'Milestones', people: 'People', curve: 'Progress curve', report: 'Project report', made: 'Made on', by: 'Made by', code: 'Code', status: 'Status', start: 'Start date', due: 'Due date',
    pct: 'Progress', planned: 'Planned so far', gap: 'Difference from plan (points)', forecast: 'Expected finish', forecast_late: 'Working days after the due date', done_n: 'Tasks complete', tasks_n: 'All tasks', hours: 'Estimated effort (hours)', hours_left: 'Effort left (hours)', undated: 'Tasks without a date of their own',
    group: 'Group', component: 'Component', task: 'Task', level: 'Level', name: 'Name', weight: 'Weight', key: 'Number', type: 'Type', priority: 'Priority', labels: 'Labels', assignee: 'Assignee', planned_start: 'Planned start', actual_start: 'Actual start', actual_done: 'Actual finish',
    state: 'Schedule state', late: 'Days late', remaining: 'Days left', test: 'Test status', review: 'Review status', depends: 'Depends on', notes: 'Notes', description: 'Description', done_date: 'Reached on', open_n: 'Open', overdue_n: 'Overdue', risk_n: 'At risk', nobody: 'Unassigned', date: 'Date', actual: 'Actual', plan: 'Planned',
    st: { planning: 'Planning', active: 'Active', on_hold: 'On hold', done: 'Done', archived: 'Archived' }, s: { overdue: 'Overdue', at_risk: 'At risk', on_track: 'On track', no_date: 'No date', done: 'Done' }, m: { done: 'Reached', overdue: 'Overdue', due_soon: 'Due soon', upcoming: 'Upcoming' },
    t: { not_tested: 'Not tested', passed: 'Passed', failed: 'Failed', retest: 'Retest' }, r: { not_reviewed: 'Not reviewed', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved' },
    ty: { task: 'Task', feature: 'Feature', bug: 'Bug', improvement: 'Improvement' }, p: { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' },
  },
};
export const texts = TEXT;
const COLOUR = { overdue: 'bad', at_risk: 'warn', due_soon: 'warn', done: 'good' };

export function reportXlsx(project, d, { lang, by, app }) {
  const T = TEXT[lang], nm = (x, k = 'name') => x[`${k}_${lang}`] || x[`${k}_ar`], s = d.schedule, level = l => project.labels?.[`${l}_${lang}`] || project.labels?.[`${l}_ar`] || T[l];
  const state = (words, x) => ({ v: words[x.state], k: COLOUR[x.state] ?? 'text' }), key = n => `${project.code}-${n}`;
  const text = width => ({ width }), num = (kind, width = 12) => ({ kind, width });
  const fact = (label, v, k = 'text') => [{ v: label, k: 'label' }, { v, k }];
  const actual = new Map(s.actual.map(p => [p.day, p.pct])), plan = new Map(s.curve.map(p => [p.day, p.pct]));
  const table = (name, cols, rows) => ({ name, columns: cols.map(c => c[1]), head: cols.map(c => c[0]), rows });
  return workbook([
    { name: T.summary, columns: [text(36), text(40)], head: null, rows: [
      [{ v: nm(project), k: 'title' }], fact(T.report, app), fact(T.made, s.today, 'date'), fact(T.by, by), [],
      fact(T.code, project.code), fact(T.status, T.st[project.status]), fact(T.start, project.start_date, 'date'), fact(T.due, project.due_date, 'date'), [],
      fact(T.pct, s.pct, 'pct'), fact(T.planned, s.planned_now, 'pct'), fact(T.gap, s.pct === null || s.planned_now === null ? null : round(s.pct - s.planned_now), 'num'), fact(T.forecast, s.forecast, 'date'), fact(T.forecast_late, s.late, 'int'), [],
      fact(T.tasks_n, d.tree.tasks, 'int'), fact(T.done_n, d.tree.done, 'int'), ...['overdue', 'at_risk', 'on_track', 'no_date'].map(k => fact(T.s[k], s.counts[k] ?? 0, 'int')), fact(T.undated, s.undated, 'int'), [],
      ...Object.keys(T.t).map(k => fact(`${T.test}: ${T.t[k]}`, d.test_counts[k] ?? 0, 'int')), ...(s.effort.total ? [[], fact(T.hours, s.effort.total, 'num'), fact(T.hours_left, s.effort.left, 'num')] : []),
    ] },
    table(T.structure, [[T.level, text(16)], [T.name, text(48)], [T.pct, num('pct', 14)], [T.tasks_n, num('int')], [T.done_n, num('int', 16)], [T.weight, num('num')]], d.tree.groups.flatMap(g => [
      [{ v: level('group'), k: 'strong' }, { v: nm(g), k: 'strong' }, g.pct, g.components.reduce((a, c) => a + c.tasks, 0), g.components.reduce((a, c) => a + c.done, 0), g.weight],
      ...g.components.map(c => [level('component'), nm(c), c.pct, c.tasks, c.done, c.weight])])),
    table(level('task') === T.task ? T.tasks : level('task'), [[T.key, text(11)], [level('task'), text(52)], [level('group'), text(24)], [level('component'), text(24)], [T.type, text(12)], [T.priority, text(12)], [T.labels, text(18)], [T.assignee, text(20)], [T.pct, num('pct')], [T.state, text(16)], [T.planned_start, num('date')], [T.due, num('date')],
      [T.actual_start, num('date')], [T.actual_done, num('date')], [T.remaining, num('int')], [T.late, num('int')], [T.test, text(14)], [T.review, text(16)], [T.hours, num('num')], [T.weight, num('num', 9)], [T.depends, text(18)], [T.notes, num('int', 11)], [T.description, text(60)]],
    d.tasks.map(t => [key(t.number), nm(t, 'title'), nm(t, 'group'), nm(t, 'component'), T.ty[t.type], T.p[t.priority], t.labels.join(', '), t.assignee, t.percent, state(T.s, t.schedule), t.planned_start, t.planned_due, t.actual_start, t.actual_done, t.schedule.late ? null : t.schedule.remaining, t.schedule.late || null,
      T.t[t.test_status], T.r[t.review_status], t.effort_hours, t.weight, t.depends_on.map(key).join(', '), t.notes || null, t.description])),
    table(T.milestones, [[T.name, text(44)], [T.due, num('date', 14)], [T.done_date, num('date', 14)], [T.state, text(16)], [T.late, num('int')]], s.milestones.map(m => [nm(m), m.due_date, m.done_date, state(T.m, m.schedule), m.schedule.late || null])),
    table(T.people, [[T.assignee, text(30)], [T.tasks_n, num('int')], [T.done_n, num('int', 16)], [T.open_n, num('int')], [T.overdue_n, num('int')], [T.risk_n, num('int', 16)], [T.hours_left, num('num', 20)]], d.people.map(p => [p.name ?? T.nobody, p.tasks, p.done, p.open, p.overdue, p.at_risk, p.hours_left])),
    table(T.curve, [[T.date, num('date', 14)], [T.plan, num('pct', 14)], [T.actual, num('pct', 14)]], [...new Set([...plan.keys(), ...actual.keys()])].sort().map(day => [day, plan.get(day) ?? null, actual.get(day) ?? null])),
  ], { rtl: lang === 'ar' });
}
