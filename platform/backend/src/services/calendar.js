// The calendar of the organisation: its working days (services/workdays.js) and the day it is there now.
import { config } from '../config.js';
import { makeCalendar } from './workdays.js';

export { addDays, daysBetween, makeCalendar } from './workdays.js';

// The calendar day at the organisation (TIME_ZONE), whatever the clock zone of the server is.
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone, dateStyle: 'short' }).format(new Date());

export async function loadCalendar(db) {
  const { weekend } = (await db.query('SELECT weekend FROM calendar')).rows[0];
  const holidays = (await db.query('SELECT day FROM holidays')).rows.map(r => r.day);
  return makeCalendar({ weekend, holidays });
}
