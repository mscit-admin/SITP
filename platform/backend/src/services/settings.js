// Settings changed from the administration pages (table app_settings), kept in memory: one server process.
import { query, tx } from '../db/pool.js';
import { audit, diff } from './logs.js';

let cache = null;
const all = () => (cache ??= query('SELECT key, value FROM app_settings')
  .then(r => Object.fromEntries(r.rows.map(x => [x.key, x.value])), e => { cache = null; throw e; }));

// → the defaults with the stored values over them. A stored key that is not among the defaults is dropped.
export async function getSettings(key, defaults) {
  const stored = (await all())[key] ?? {};
  return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, Object.hasOwn(stored, k) ? stored[k] : v]));
}

// Merges `changes` into the stored value and writes one audit row with only what changed.
// forAudit: turns { before, after } into what the audit row may show (e.g. without the bytes of a picture).
// inTx(db): more work in the same transaction. → false when nothing changed.
export async function saveSettings(req, key, defaults, changes, { forAudit = x => x, inTx = async () => {} } = {}) {
  const changed = await tx(async db => {
    await db.query(`INSERT INTO app_settings(key, value) VALUES ($1, '{}') ON CONFLICT DO NOTHING`, [key]);
    const stored = (await db.query('SELECT value FROM app_settings WHERE key = $1 FOR UPDATE', [key])).rows[0].value;
    const change = diff({ ...defaults, ...stored }, changes);
    if (!change) return false;
    await db.query('UPDATE app_settings SET value = $2, updated_at = now(), updated_by = $3 WHERE key = $1',
      [key, JSON.stringify({ ...stored, ...change.after }), req.user.id]);
    await inTx(db);
    await audit(db, req, { action: 'update', entity: 'settings', label: key, ...forAudit(change) });
    return true;
  });
  cache = null;
  return changed;
}
export const forgetSettings = () => { cache = null; };        // tests that write the table directly
