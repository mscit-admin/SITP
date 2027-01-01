// Working days: everything except the weekly days off and the public holidays, and the days that are worked all the same
// (`worked`, which comes before both). Days are 'YYYY-MM-DD' strings.
// Pure, without imports: the Gantt chart in the browser counts with the same code (see services/shift.js).
const DAY = 86_400_000;
const num = d => Date.parse(d + 'T00:00:00Z') / DAY;
const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
export const addDays = (d, n) => iso(num(d) + n);
export const daysBetween = (a, b) => num(b) - num(a);

export function makeCalendar({ weekend, holidays, worked = [] }) {
  const off = new Set(weekend);
  const dow = n => (((n + 4) % 7) + 7) % 7;              // day 0 (1970-01-01) was a Thursday
  // holidays on a day off anyway change nothing
  const all = new Set(worked.map(num)), free = [...new Set(holidays)].map(num).filter(n => !off.has(dow(n)) && !all.has(n));
  const freeSet = new Set(free), extra = [...all].filter(n => off.has(dow(n)));
  const working = n => all.has(n) || (!off.has(dow(n)) && !freeSet.has(n));
  // working days in [a, b], both included; 0 when b < a
  const count = (a, b) => {
    const from = num(a), to = num(b);
    if (to < from) return 0;
    const weeks = Math.floor((to - from + 1) / 7);
    let n = weeks * (7 - off.size);
    for (let d = from + weeks * 7; d <= to; d++) if (!off.has(dow(d))) n++;
    for (const h of free) if (h >= from && h <= to) n--;
    for (const x of extra) if (x >= from && x <= to) n++;
    return n;
  };
  return {
    isWorking: d => working(num(d)),
    count,
    lastWorkingDay: d => { let n = num(d); while (!working(n)) n--; return iso(n); },
    // the n-th working day after d (n >= 1)
    after: (d, n) => { let x = num(d); while (n > 0) { x++; if (working(x)) n--; } return iso(x); },
  };
}
