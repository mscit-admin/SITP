// Presence: opened by a complete sign-in (or the first request of a day, or the button), closed by signing out (or the
// button). What nobody closed ends where the person was last seen and is marked as not confirmed. Times are instants; a
// presence belongs to the day of the organisation (TIME_ZONE) on which it began. One server process.
import { config } from '../config.js';
import { query, tx } from '../db/pool.js';
import { LIVE, limits } from '../middleware/auth.js';
import { bad, conflict, notFound } from '../utils/http.js';
import { fromWall, toWall } from './announcements.js';
import { audit, logger } from './logs.js';
import { calendarsOfPeople } from './peoplecal.js';
import { getSettings } from './settings.js';

export const KEY = 'attendance';
// since: the day it was turned on, set by the server
export const DEFAULTS = { enabled: false, by_sign_in: true, day_start: '08:00', day_end: '16:00', grace: 15, annual_days: 30, since: null };
export const attendance = () => getSettings(KEY, DEFAULTS);
export const dayOf = at => toWall(at).slice(0, 10);
export const wallTime = at => toWall(at).slice(11);

// SQL: is user `u` followed? Not system administrators and not those who are only a client, unless it was decided for the person.
export const FOLLOWED = u => `coalesce(${u}.followed, NOT ${u}.is_system_admin AND NOT (EXISTS (SELECT 1 FROM project_members fm WHERE fm.user_id = ${u}.id)
  AND NOT EXISTS (SELECT 1 FROM project_members fm WHERE fm.user_id = ${u}.id AND fm.role <> 'client')))`;
// SQL: may the reader (me: their id, admin: are they a system administrator) decide for user `u`? Nobody for themselves.
export const DECIDES = (u, me, admin) => `(${u}.id <> ${me} AND (${admin} OR ${u}.manager_id = ${me}))`;

const MINUTE = 60_000;
const PATIENCE = '30 minutes';                            // to sign in again after sessions were ended, before a presence is closed
const MOST = '8 hours';                                   // after the end of the working day, or after a later start
const LIMIT = (end, zone) => `(greatest((p.day + ${end}::time) AT TIME ZONE ${zone}, p.started_at) + interval '${MOST}')`;

// Closes what has ended without anybody saying so. gone: also where no session is live any more.
async function settle(at, { userId = null, gone = false } = {}) {
  const s = await attendance();
  return (await query(`UPDATE presences p SET confirmed = false, ended_at = greatest(p.started_at, least(p.seen_at, ${LIMIT('$5', '$6')}))
    WHERE p.ended_at IS NULL AND ($3::int IS NULL OR p.user_id = $3) AND (${LIMIT('$5', '$6')} < $4::timestamptz
      OR (p.day <> $7::date AND p.seen_at < $4::timestamptz - interval '4 hours')
      OR ($8 AND p.seen_at < $4::timestamptz - interval '${PATIENCE}' AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = p.user_id AND s.mfa_stage IS NULL AND ${LIVE})))`,
  [...await limits(), userId, at, s.day_end, config.timeZone, dayOf(at), gone])).rowCount;
}
// → false when the person is there already, or is not followed. first: only when the day has none yet.
const open = async (userId, at, first = false) => (await query(`INSERT INTO presences(user_id, day, started_at, seen_at)
  SELECT u.id, $2::date, $3::timestamptz, $3 FROM users u WHERE u.id = $1 AND u.is_active AND ${FOLLOWED('u')} AND NOT ($4 AND EXISTS (SELECT 1 FROM presences p WHERE p.user_id = u.id AND p.day = $2::date))
  ON CONFLICT DO NOTHING`, [userId, dayOf(at), at, first])).rowCount > 0;
const seenNow = async (userId, at) => (await query('UPDATE presences SET seen_at = greatest(seen_at, $2) WHERE user_id = $1 AND ended_at IS NULL', [userId, at])).rowCount > 0;
const close = async (userId, at) => (await query(`UPDATE presences SET ended_at = greatest(started_at, $2), seen_at = greatest(seen_at, $2), confirmed = true
  WHERE user_id = $1 AND ended_at IS NULL`, [userId, at])).rowCount > 0;

// Signing in and out goes on, whatever happens here.
const quietly = fn => fn().catch(e => { logger.error({ err: e.message }, 'attendance failed'); return null; });

export const signedIn = (userId, at = new Date()) => quietly(async () => {
  const s = await attendance();
  if (!s.enabled) return;
  await settle(at, { userId });
  if (!await seenNow(userId, at) && s.by_sign_in) await open(userId, at);
});
// → true when the presence goes on because another device is still signed in
export const signedOut = (userId, at = new Date()) => quietly(async () => {
  if (!(await attendance()).enabled) return false;
  await settle(at, { userId });
  const other = (await query(`SELECT 1 FROM sessions s WHERE ${LIVE} AND s.user_id = $3 AND s.mfa_stage IS NULL`, [...await limits(), userId])).rowCount > 0;
  if (!other) { await close(userId, at); return false; }
  return (await query('SELECT 1 FROM presences WHERE user_id = $1 AND ended_at IS NULL', [userId])).rowCount > 0;
});

// Requests that open pages make by themselves say nothing about the person; nor do signing in and out, which are counted above.
const BY_ITSELF = /^\/(?:me\/(?:live|notifications)|chat|announcements)(?:\/|$)/;
const counts = req => (req.path.startsWith('/auth/') ? req.path === '/auth/me' : req.method !== 'GET' || !BY_ITSELF.test(req.path));
const last = new Map();                                   // user id → { at, day }: at most one look at the database a minute
export const forgetSeen = () => { last.clear(); expected = null; };      // tests
export async function seen(userId, at = new Date()) {
  const s = await attendance(), before = last.get(userId);
  if (!s.enabled || (before && at - before.at < MINUTE)) return;
  const day = dayOf(at), fresh = before?.day !== day;
  last.set(userId, { at, day });
  try {
    if (fresh) await settle(at, { userId });
    // somebody who signed in yesterday arrives with the first request of today
    if (!await seenNow(userId, at) && fresh && s.by_sign_in) await open(userId, at, true);
  } catch (e) { last.delete(userId); throw e; }
}
export async function seenMiddleware(req, res, next) {
  if (req.user && !req.session.mfa_stage && counts(req)) await quietly(() => seen(req.user.id));
  next();
}

// The buttons
export async function leaveNow(userId, at = new Date()) {
  await settle(at, { userId });
  if (!await close(userId, at)) throw conflict('not_present');
}
export async function backNow(userId, at = new Date()) {
  await settle(at, { userId });
  if (!await open(userId, at) && !await seenNow(userId, at)) throw conflict('attendance_not_followed');
}

// Every minute (server.js), also right after a start: ends what has ended, and once a day notes who is expected.
let expected = null;
export async function sweep(at = new Date()) {
  const s = await attendance();
  if (!s.enabled) return null;
  const closed = await settle(at, { gone: true }), day = dayOf(at);
  if (expected !== day && s.since < day) { await expect(s, day, wallTime(at)); expected = day; }
  return { closed };
}
// A service that was down in the morning cannot say who was late, and one that was down all day says nothing.
const expect = (s, day, now) => tx(async db => {
  await db.query('LOCK TABLE attendance_days IN SHARE ROW EXCLUSIVE MODE');
  if (now >= s.day_end || (await db.query('SELECT 1 FROM attendance_days WHERE day = $1 LIMIT 1', [day])).rowCount) return;
  const ids = (await db.query(`SELECT u.id FROM users u WHERE u.is_active AND u.created_at < ($1::date)::timestamp AT TIME ZONE $2 AND ${FOLLOWED('u')}`, [day, config.timeZone])).rows.map(u => u.id);
  const cals = await calendarsOfPeople(db, ids);
  await db.query('INSERT INTO attendance_days(user_id, day, starts, grace) SELECT unnest($1::int[]), $2::date, $3::time, $4::int',
    [ids.filter(id => cals.get(id).isWorking(day)), day, now <= lateAfter(s.day_start, s.grace) ? s.day_start : null, s.grace]);
});
// 'HH:MM' + minutes, within the day
export const lateAfter = (start, grace) => {
  const m = Math.min(1439, Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5)) + grace);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

// In the transaction of the settings. What is open ends where the person was last seen, and today stops counting.
export async function settingsChanged(db, before, after, today) {
  if (before.enabled !== after.enabled) await db.query('DELETE FROM attendance_days WHERE day = $1', [today]);
  else if (after.enabled) await db.query('UPDATE attendance_days SET starts = $2, grace = $3 WHERE day = $1 AND starts IS NOT NULL', [today, after.day_start, after.grace]);
  if (!after.enabled) await stopFollowing(db);
  last.clear();
}
export const stopFollowing = (db, userId = null) => db.query(`UPDATE presences SET confirmed = false, ended_at = greatest(started_at, seen_at)
  WHERE ended_at IS NULL AND ($1::int IS NULL OR user_id = $1)`, [userId]);

// ---- who decides ----
// → the person, if the reader may decide for them; otherwise the same answer as for nobody
export async function personFor(req, userId, db = { query }) {
  const u = (await db.query(`SELECT u.id, u.username, u.full_name, u.manager_id, u.annual_leave_days, u.is_active, ${FOLLOWED('u')} AS followed FROM users u
    WHERE u.id = $1 AND ${DECIDES('u', '$2::int', '$3')}`, [userId, req.user.id, req.user.is_system_admin])).rows[0];
  if (!u) throw notFound('user_not_found');
  return u;
}
// → null while it is off, else { mine: the person is followed, team: they decide for somebody }
export async function partOf(user) {
  if (!(await attendance()).enabled) return null;
  return (await query(`SELECT ${FOLLOWED('u')} AS mine, u.is_system_admin OR EXISTS (SELECT 1 FROM users r WHERE r.manager_id = u.id AND r.is_active) AS team FROM users u WHERE u.id = $1`, [user.id])).rows[0];
}
// One change after another for a person: requests and corrections look at what is there first.
export const lockPerson = (db, userId) => db.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);

// ---- corrections ----
const shown = p => ({ start: toWall(p.started_at), end: toWall(p.ended_at), confirmed: p.confirmed });
const plain = x => ({ ...x, start: x.start.replace('T', ' '), end: x.end?.replace('T', ' ') ?? null });
// Adds a presence (id null), changes its times or takes it back (remove). start, end: wall clock of the organisation, as in toWall().
export const correct = (req, { userId = null, id = null, start, end, reason, remove = false }) => tx(async db => {
  const found = id && (await db.query('SELECT user_id FROM presences WHERE id = $1 AND NOT voided', [id])).rows[0];
  if (id && !found) throw notFound();
  const u = await personFor(req, found?.user_id ?? userId, db).catch(e => { throw id ? notFound() : e; });
  await lockPerson(db, u.id);
  const old = id && (await db.query('SELECT * FROM presences WHERE id = $1 AND NOT voided FOR UPDATE', [id])).rows[0];
  if (id && !old) throw notFound();
  if (!id && !u.followed) throw conflict('attendance_not_followed');
  let next = null;
  if (remove) await db.query('UPDATE presences SET voided = true, ended_at = coalesce(ended_at, greatest(started_at, seen_at)) WHERE id = $1', [id]);
  else {
    // a time that was not touched keeps its seconds
    const from = old && shown(old).start === start ? old.started_at : fromWall(start), to = end === null ? null : old && shown(old).end === end ? old.ended_at : fromWall(end), now = new Date();
    if (from > now || (to && (to > now || to < from || to - from > 24 * 60 * MINUTE)) || (!to && (!old || old.ended_at)) || (old && start.slice(0, 10) !== old.day)) throw bad('presence_times');
    if ((await db.query(`SELECT 1 FROM presences WHERE user_id = $1 AND NOT voided AND id IS DISTINCT FROM $2 AND started_at < coalesce($4::timestamptz, 'infinity') AND coalesce(ended_at, 'infinity') > $3`, [u.id, id, from, to])).rowCount) throw conflict('presence_overlap');
    next = old ? (await db.query('UPDATE presences SET started_at = $2, ended_at = $3, confirmed = true WHERE id = $1 RETURNING *', [id, from, to])).rows[0]
      : (await db.query('INSERT INTO presences(user_id, day, started_at, ended_at) VALUES ($1,$2,$3,$4) RETURNING *', [u.id, start.slice(0, 10), from, to])).rows[0];
  }
  const before = old ? shown(old) : null, after = next && shown(next);
  await db.query('INSERT INTO presence_changes(presence_id, changed_by, reason, before, after) VALUES ($1,$2,$3,$4,$5)', [id ?? next.id, req.user.id, reason, before && JSON.stringify(before), after && JSON.stringify(after)]);
  await audit(db, req, { action: remove ? 'remove' : old ? 'update' : 'create', entity: 'presence', entityId: id ?? next.id, label: u.username, before: before && plain(before), after: { ...(after && plain(after)), reason } });
  return { id: id ?? next.id };
});
