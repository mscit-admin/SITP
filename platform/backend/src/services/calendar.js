// Who works on which days (services/workdays.js counts them), and the day it is at the organisation now. Three layers: the
// calendar of the organisation; a project may have its own weekly days off and dated exceptions; a person may have their own
// weekly days off in a project, where the dated exceptions and the public holidays hold for them too.
import { config } from '../config.js';
import { makeCalendar } from './workdays.js';

export { addDays, daysBetween, makeCalendar } from './workdays.js';

// The calendar day at the organisation (TIME_ZONE), whatever the clock zone of the server is.
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone, dateStyle: 'short' }).format(new Date());

const ofOrganisation = async db => ({
  weekend: (await db.query('SELECT weekend FROM calendar')).rows[0].weekend,
  holidays: (await db.query('SELECT day FROM holidays')).rows.map(r => r.day), worked: [],
});
export const loadCalendar = async db => makeCalendar(await ofOrganisation(db));

const sameWeek = (a, b) => String(a.toSorted()) === String(b.toSorted());
// The calendars of these projects and of everybody in them, with the same few statements for one project as for many.
// → { of(project, person?) → calendar, days(project, person?) → { weekend, holidays, worked } it is made of,
//     whose(project, person?) → whose days these are, null: the organisation's, people(project) → Map(person → days), where they
//     differ from the project's }
export async function loadCalendars(db, projectIds) {
  const org = await ofOrganisation(db), rows = async sql => (await db.query(sql, [projectIds])).rows;
  const weeks = new Map((await rows('SELECT project_id, weekend FROM project_weeks WHERE project_id = ANY($1)')).map(r => [r.project_id, r.weekend]));
  const dated = Map.groupBy(await rows('SELECT project_id, day, works FROM project_days WHERE project_id = ANY($1) ORDER BY day'), r => r.project_id);
  const agreed = Map.groupBy(await rows('SELECT project_id, user_id, weekend FROM project_members WHERE project_id = ANY($1) AND weekend IS NOT NULL'), r => r.project_id);

  const projects = new Map(), people = new Map(), none = new Map(), made = new Map();
  // days that are the organisation's are that object, so that equal calendars are made once and are known to be equal
  const daysWith = (weekend, rest) => (sameWeek(weekend, rest.weekend) ? rest : rest.holidays === org.holidays && sameWeek(weekend, org.weekend) ? org : { ...rest, weekend });
  for (const id of projectIds) {
    const list = dated.get(id), rest = list ? { ...org, holidays: [...org.holidays, ...list.filter(d => !d.works).map(d => d.day)], worked: list.filter(d => d.works).map(d => d.day) } : org;
    const own = daysWith(weeks.get(id) ?? org.weekend, rest), same = new Map([[String(own.weekend.toSorted()), own]]);
    projects.set(id, own);
    for (const m of agreed.get(id) ?? []) {
      const key = String(m.weekend.toSorted());
      if (!same.has(key)) same.set(key, daysWith(m.weekend, own));
      if (same.get(key) === own) continue;
      if (!people.has(id)) people.set(id, new Map());
      people.get(id).set(m.user_id, same.get(key));
    }
  }
  const days = (project, person) => people.get(project)?.get(person) ?? projects.get(project) ?? org;
  return {
    days,
    of: (project, person) => { const d = days(project, person); if (!made.has(d)) made.set(d, makeCalendar(d)); return made.get(d); },
    whose: (project, person) => { const d = days(project, person); return d === org ? null : d === projects.get(project) ? 'project' : 'person'; },
    people: project => people.get(project) ?? none,
  };
}

// The days on which at least one of several is at work.
function together(list) {
  const weekend = list[0].weekend.filter(n => list.every(d => d.weekend.includes(n))), plain = makeCalendar({ weekend, holidays: [] }), cals = list.map(makeCalendar);
  const holidays = [], worked = [];
  for (const day of new Set(list.flatMap(d => [...d.holidays, ...d.worked]))) {
    const works = cals.some(c => c.isWorking(day));
    if (works !== plain.isWorking(day)) (works ? worked : holidays).push(day);
  }
  return makeCalendar({ weekend, holidays, worked });
}
// → Map(person → calendar): a person works on a day when one of their projects in planning or active works on it for them;
// without such a project the organisation's calendar counts.
export async function calendarsOfPeople(db, userIds) {
  const at = Map.groupBy((await db.query(`SELECT m.user_id, m.project_id FROM project_members m JOIN projects p ON p.id = m.project_id
    WHERE m.user_id = ANY($1) AND m.role IN ('manager', 'member') AND p.status IN ('planning', 'active')`, [userIds])).rows, r => r.user_id);
  const cals = await loadCalendars(db, [...new Set([...at.values()].flat().map(r => r.project_id))]), nobody = cals.of(null), made = new Map(), number = new Map();
  return new Map(userIds.map(id => {
    const list = [...new Set((at.get(id) ?? []).map(r => cals.days(r.project_id, id)))];
    if (!list.length) return [id, nobody];
    // many people have the same projects
    const key = list.map(d => { if (!number.has(d)) number.set(d, number.size); return number.get(d); }).sort().join();
    if (!made.has(key)) made.set(key, together(list));
    return [id, made.get(key)];
  }));
}
