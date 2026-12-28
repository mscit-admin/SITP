import pino from 'pino';
import { config } from '../config.js';
import { query } from '../db/pool.js';

export const logger = pino({ level: config.logLevel });       // JSON lines on stdout (journald on the server)

// Sign-in and security events. Never contains a password or code.
export async function logAuth(req, { db = { query }, user = null, username = null, event, success, detail = null }) {
  await db.query(`INSERT INTO auth_log(user_id, username, event, success, detail, ip, user_agent) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [user?.id ?? null, user?.username ?? username, event, success, detail && JSON.stringify(detail), req.ip,
      req.get('user-agent')?.slice(0, 300) ?? null]);
}

// One audit row, inside the transaction of the change it describes (db is required on purpose).
// Call it last in the transaction: it holds the lock of the chain until COMMIT.
export async function audit(db, req, { projectId = null, action, entity, entityId = null, label = '', before = null, after = null }) {
  await db.query(`INSERT INTO audit_log(project_id, user_id, username, action, entity, entity_id, label, old_value, new_value, ip)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
  [projectId, req.user.id, req.user.username, action, entity, entityId, label,
    before && JSON.stringify(before), after && JSON.stringify(after), req.ip]);
}

// Only the fields of `changes` that really differ → { before, after }, or null when nothing changed.
export function diff(row, changes) {
  const before = {}, after = {};
  for (const [k, v] of Object.entries(changes)) {
    if (JSON.stringify(row[k]) !== JSON.stringify(v)) { before[k] = row[k]; after[k] = v; }
  }
  return Object.keys(after).length ? { before, after } : null;
}
