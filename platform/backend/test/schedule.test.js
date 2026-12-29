// Working days, schedule states, S-curve and forecast (no database).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, makeCalendar } from '../src/services/calendar.js';
import { projectSchedule, taskSchedule } from '../src/services/schedule.js';

// 2026-03-01 is a Sunday; Friday and Saturday are off
const cal = makeCalendar({ weekend: [5, 6], holidays: ['2026-03-10', '2026-03-13'] });   // a Tuesday, and a Friday that changes nothing

test('working days: weekend and holidays do not count', () => {
  assert.equal(cal.count('2026-03-01', '2026-03-07'), 5);
  assert.equal(cal.count('2026-03-06', '2026-03-07'), 0);
  assert.equal(cal.count('2026-03-08', '2026-03-14'), 4);
  assert.equal(cal.count('2026-03-05', '2026-03-04'), 0);
  assert.equal(cal.after('2026-03-05', 1), '2026-03-08');       // Thursday → Sunday
  assert.equal(cal.after('2026-03-09', 1), '2026-03-11');       // over the holiday
  assert.equal(cal.lastWorkingDay('2026-03-07'), '2026-03-05');
  // the fast count equals counting day by day
  for (let i = 0; i < 40; i++) for (let j = i; j < 40; j += 3) {
    const a = addDays('2026-02-20', i), b = addDays('2026-02-20', j);
    let n = 0;
    for (let d = a; d <= b; d = addDays(d, 1)) if (cal.isWorking(d)) n++;
    assert.equal(cal.count(a, b), n, `${a}…${b}`);
  }
});

test('task states: overdue starts with the first working day after the due date', () => {
  const x = { percent: 50, planned_start: null, planned_due: '2026-03-05' };             // a Thursday
  const at = (day, t = x) => { const s = taskSchedule(t, cal, day); return [s.state, s.late, s.remaining]; };
  assert.deepEqual(at('2026-03-05'), ['at_risk', 0, 1]);
  assert.deepEqual(at('2026-03-07'), ['at_risk', 0, 0]);
  assert.deepEqual(at('2026-03-08'), ['overdue', 1, 0]);
  assert.deepEqual(at('2026-02-25'), ['on_track', 0, 7]);
  // with a start: behind the expected share, not only near the date (4 of 10 working days over → 40% expected)
  const y = { percent: 10, planned_start: '2026-02-15', planned_due: '2026-02-26' };
  assert.deepEqual(taskSchedule(y, cal, '2026-02-19'), { state: 'at_risk', remaining: 6, late: 0, expected: 40 });
  assert.equal(taskSchedule({ ...y, percent: 21 }, cal, '2026-02-19').state, 'on_track');
  assert.equal(taskSchedule({ percent: 100, planned_due: '2026-03-05', actual_done: '2026-03-09' }, cal, '2026-06-01').late, 2);
  assert.equal(taskSchedule({ percent: 0, planned_due: null }, cal, '2026-03-05').state, 'no_date');
});

test('S-curve: weighted plan from 0 to 100, project dates for undated tasks, forecast from the pace', () => {
  const tree = { pct: 30, groups: [{ id: 1, weight: 1, pct: 30, components: [{ id: 1, weight: 1, pct: 30 }] }] };
  const tasks = [{ id: 1, component_id: 1, weight: 3, planned_start: '2026-03-01', planned_due: '2026-03-05', actual_start: '2026-03-01' },
    { id: 2, component_id: 1, weight: 1, planned_start: null, planned_due: null }];
  const input = { project: { start_date: '2026-03-01', due_date: '2026-03-19' }, tree, tasks, snapshots: [], cal, day: '2026-03-09' };
  const s = projectSchedule(input);
  assert.deepEqual([s.curve[0].day, s.curve.at(-1)], ['2026-03-01', { day: '2026-03-19', pct: 100 }]);
  assert.ok(s.curve.every((p, i) => !i || p.pct >= s.curve[i - 1].pct));
  assert.equal(s.planned_now, 85.7);                          // 75% done, and 6 of 14 working days of the other quarter
  assert.equal(s.undated, 1);
  // 30% in 7 working days; the 70% left need 17: 2026-03-11 … 2026-04-02
  assert.deepEqual([s.pace, s.forecast, s.late], [4.29, '2026-04-02', 10]);
  // snapshots win over the first start: 10 points in 5 working days
  const later = projectSchedule({ ...input, snapshots: [{ day: '2026-03-02', pct: 20 }] });
  assert.deepEqual([later.pace, later.actual.length], [2, 2]);
  assert.equal(projectSchedule({ ...input, tree: { pct: 0, groups: tree.groups } }).forecast, null);
  assert.deepEqual(projectSchedule({ ...input, project: { start_date: null, due_date: null }, tasks: [tasks[1]] }).curve, []);
});
