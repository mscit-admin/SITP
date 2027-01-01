// Notifications by email. Every minute the news that is not read yet goes out, to each person in the way they chose for
// its group: soon (news of the same minutes in one email), once a day, or not at all. What an email says is read through
// the person's access at that moment, as on the page of the notifications. One server process.
import { query } from '../db/pool.js';
import { today } from './calendar.js';
import { toWall } from './announcements.js';
import { publicBranding } from './branding.js';
import { logger } from './logs.js';
import { mailSettings, send } from './mailer.js';
import { newsMail } from './mailtext.js';
import { listNotifications } from './notifications.js';

export const GROUPS = {
  assigned: ['assigned', 'request_asked', 'project_added', 'leave_asked'], mention: ['mention', 'chat_mention', 'group_mention'], dates: ['due_soon', 'overdue', 'milestone_due_soon', 'milestone_overdue'], follow: ['note', 'change', 'request_approved', 'request_rejected', 'leave_approved', 'leave_rejected'],
};
export const CHOICES = ['now', 'daily', 'off'];
const DEFAULT = { assigned: 'now', mention: 'now', dates: 'daily', follow: 'daily' };
export const prefsOf = stored => ({ ...DEFAULT, ...stored });

const SETTLE = 2 * 60_000;                                // time to read it on the page first, and for more to join it
const APART = 10 * 60_000;                                // between two emails of news to one person
const LATER = 30 * 60_000;                                // after an address or a text was refused for now
const LONGEST = 30 * 60_000;
export const pace = { until: 0, wait: 0, later: new Map(), busy: false };     // forgotten when the settings change
export const tryNow = () => { Object.assign(pace, { until: 0, wait: 0 }); pace.later.clear(); };

const settle = ids => query('UPDATE notifications SET emailed_at = now() WHERE id = ANY($1)', [ids]);
// What is there now is not sent when email is turned on, nor a summary for a day that is half over. db: the transaction of the change
export const startClean = async (db, s, now = new Date()) => {
  await db.query('UPDATE notifications SET emailed_at = now() WHERE emailed_at IS NULL');
  if (Number(toWall(now).slice(11, 13)) >= s.digest_hour) await db.query('UPDATE users SET digest_day = $1', [today()]);
};

export async function sendNews(now = Date.now()) {
  if (pace.busy) return null;
  pace.busy = true;
  try { return await round(now); } finally { pace.busy = false; }
}
async function round(now) {
  const s = await mailSettings();
  if (!s.enabled || now < pace.until) return null;
  const day = today(), summary = Number(toWall(new Date(now)).slice(11, 13)) >= s.digest_hour, brand = await publicBranding();
  // three days: after a long failure nobody gets old news. An account that was never opened gets the invitation only.
  const people = (await query(`SELECT u.id, u.username, u.full_name, u.email, u.language, u.is_system_admin, u.email_prefs, u.emailed_at, u.digest_day IS DISTINCT FROM $1::date AS due FROM users u
    WHERE u.is_active AND u.email IS NOT NULL AND NOT u.must_change_password AND EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.emailed_at IS NULL AND n.read_at IS NULL
      AND n.created_at > now() - interval '3 days') ORDER BY u.id`, [day])).rows;
  let sent = 0;
  for (const u of people) {
    if ((pace.later.get(u.id) ?? 0) > now) continue;
    const prefs = prefsOf(u.email_prefs), choice = n => prefs[Object.keys(GROUPS).find(g => GROUPS[g].includes(n.kind))];
    const list = await listNotifications(u, { unread: true, toEmail: true });
    const off = list.filter(n => choice(n) === 'off'), soon = list.filter(n => choice(n) === 'now'), daily = list.filter(n => choice(n) === 'daily');
    if (off.length) await settle(off.map(n => n.id));
    const ripe = soon.some(n => now - n.created_at >= SETTLE) && now - (u.emailed_at ?? 0) >= APART, digest = summary && u.due && daily.length > 0;
    // the summary takes along what waits to be sent soon
    const news = digest ? [...soon, ...daily] : ripe ? soon : [];
    if (!news.length) continue;
    const error = await send(digest ? 'digest' : 'news', u, newsMail({ lang: u.language, brand, base: s.base_url }, u, news, digest), s);
    if (error?.scope === 'server') {                      // for everybody: wait 1, 2, 4 … 30 minutes
      pace.wait = Math.min(LONGEST, pace.wait * 2 || 60_000);
      pace.until = now + pace.wait;
      return { sent, error: error.code };
    }
    pace.wait = 0;
    if (error && !error.final) { pace.later.set(u.id, now + LATER); continue; }
    pace.later.delete(u.id);
    await settle(news.map(n => n.id));
    await query('UPDATE users SET emailed_at = now(), digest_day = CASE WHEN $2 THEN $3 ELSE digest_day END WHERE id = $1', [u.id, digest, day]);
    if (!error) sent++;
  }
  // the day is done also for those who had nothing for it: what comes later waits for tomorrow's summary
  if (summary) await query('UPDATE users SET digest_day = $1 WHERE digest_day IS DISTINCT FROM $1 AND id <> ALL ($2)', [day, [...pace.later.keys()]]);
  return { sent };
}
export const cleanMailLog = () => query(`DELETE FROM email_log WHERE at < now() - interval '90 days'`).then(() => query('DELETE FROM password_links WHERE expires_at < now()'))
  .catch(e => logger.warn({ err: e.message }, 'cleanup of the email log failed'));
