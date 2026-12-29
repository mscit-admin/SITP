// Per-account pause after repeated wrong passwords or codes: 1, 2, 4 ... minutes, at most the policy's lock_minutes. It ends by
// itself; the counter restarts after an hour without failures and is cleared by a complete sign-in.
import { query } from '../db/pool.js';
import { HttpError } from '../utils/http.js';
import { logAuth } from './logs.js';
import { policy } from './policy.js';

// One check at a time per account, so concurrent guesses see each other's failures.
const queues = new Map();
export function serialize(key, fn) {
  const run = (queues.get(key) ?? Promise.resolve()).then(fn);
  const tail = run.then(() => {}, () => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return run;
}

export const isPaused = u => !!u.locked_until && new Date(u.locked_until) > new Date();
export const pausedError = u => new HttpError(429, 'too_many_attempts',
  { retry_after: Math.max(1, Math.ceil((new Date(u.locked_until) - Date.now()) / 1000)) });

// → the account's new { failed_attempts, locked_until }
export async function registerFailure(req, u, event) {
  const p = await policy();
  const row = (await query(`UPDATE users SET
      failed_attempts = n.v, last_failed_at = now(),
      locked_until = CASE WHEN n.v >= $2
        THEN now() + least(make_interval(mins => $3), make_interval(secs => 60 * power(2, least(n.v - $2, 20)))) END
    FROM (SELECT CASE WHEN last_failed_at > now() - interval '1 hour' THEN failed_attempts + 1 ELSE 1 END AS v
          FROM users WHERE id = $1) n
    WHERE id = $1 RETURNING failed_attempts, locked_until`,
  [u.id, p.max_failed_logins, p.lock_minutes])).rows[0];
  await logAuth(req, { user: u, event, success: false, detail: { attempts: row.failed_attempts, paused_until: row.locked_until } });
  return row;
}
export const clearFailures = (userId, db = { query }) =>
  db.query('UPDATE users SET failed_attempts=0, locked_until=NULL, last_failed_at=NULL WHERE id=$1', [userId]);
