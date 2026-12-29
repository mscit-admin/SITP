import { config } from '../config.js';
import { query } from '../db/pool.js';
import { sha256 } from './crypto.js';

// Wall clock of the organisation (TIME_ZONE) as 'YYYY-MM-DDTHH:MM', the format of <input type="datetime-local">.
export const toWall = (at, zone = config.timeZone) => (at === null ? null
  : new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' }).format(at).replace(' ', 'T'));
// The reverse. The offset is taken twice, because it can differ around a change of summer time.
export function fromWall(wall, zone = config.timeZone) {
  const utc = Date.parse(wall + 'Z'), offset = t => Date.parse(toWall(new Date(t), zone) + 'Z') - t;
  return new Date(utc - offset(utc - offset(utc)));
}

const STATE = `CASE WHEN NOT is_active OR ends_at <= now() THEN 'ended' WHEN starts_at > now() THEN 'scheduled' ELSE 'showing' END`;

// What a reader sees decides the version: after an edit of it, a dismissed message shows again.
const version = a => sha256(JSON.stringify([a.text_ar, a.text_en, a.kind])).slice(0, 16);
export const currentAnnouncements = async () => (await query(`SELECT id, text_ar, text_en, kind FROM announcements
  WHERE ${STATE} = 'showing' ORDER BY kind = 'warning' DESC, starts_at DESC, id DESC`)).rows.map(a => ({ ...a, version: version(a) }));

export const allAnnouncements = async () => (await query(`SELECT id, text_ar, text_en, kind, starts_at, ends_at, is_active, ${STATE} AS state,
    (SELECT full_name FROM users u WHERE u.id = created_by) AS created_by
  FROM announcements ORDER BY array_position(ARRAY['showing', 'scheduled', 'ended'], ${STATE}), starts_at DESC, id DESC`)).rows
  .map(a => ({ ...a, starts_at: toWall(a.starts_at), ends_at: toWall(a.ends_at) }));
