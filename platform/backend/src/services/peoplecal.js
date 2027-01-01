// The days off of people: user id → a calendar as makeCalendar() gives it (services/workdays.js).
import { loadCalendar } from './calendar.js';

// For now everybody has the calendar of the organisation.
export async function calendarsOfPeople(db, userIds) {
  const cal = await loadCalendar(db);
  return new Map(userIds.map(id => [id, cal]));
}
