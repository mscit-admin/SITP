// Creates the first system administrator, or gives an existing account administrator rights and a new password:
//   npm run create-admin -- <username> "<full name>"
// Prints a temporary password that must be changed at the first sign-in. With --password-stdin the password is the first
// line of standard input instead, and stays (exit code 2: refused by the password rules).
import { readFileSync } from 'node:fs';
import { assertConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { pool, tx } from '../src/db/pool.js';
import { temporaryPassword } from '../src/services/crypto.js';
import { checkPolicy, hashPassword } from '../src/services/passwords.js';
import { policy } from '../src/services/policy.js';

const [username, fullName] = process.argv.slice(2).filter(a => a !== '--password-stdin');
const chosen = process.argv.includes('--password-stdin') ? readFileSync(0, 'utf8').split('\n')[0] : null;
if (!/^[a-z0-9][a-z0-9._-]+$/.test(username || '') || !fullName?.trim()) {
  console.error('usage: npm run create-admin -- <username> "<full name>"   (username: a-z 0-9 . _ -)');
  process.exit(1);
}
assertConfig();
await migrate({ log: () => {} });
if (chosen !== null) {
  const reasons = checkPolicy(chosen, { username, min: (await policy()).password_min_admin });
  if (reasons.length) { console.error('password refused: ' + reasons.join(', ')); process.exit(2); }
}
const password = chosen ?? temporaryPassword(), hash = await hashPassword(password);
await tx(async db => {
  const id = (await db.query(`INSERT INTO users(username, full_name, password_hash, is_system_admin, must_change_password) VALUES ($1,$2,$3,true,$4)
    ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_system_admin = true, is_active = true,
      must_change_password = EXCLUDED.must_change_password, failed_attempts = 0, locked_until = NULL RETURNING id`, [username, fullName.trim(), hash, chosen === null])).rows[0].id;
  await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
  await db.query(`INSERT INTO audit_log(username, action, entity, entity_id, label) VALUES ('command line', 'create_admin', 'user', $1, $2)`, [id, username]);
});
console.log(`administrator: ${username}${chosen === null ? `\ntemporary password: ${password}` : ''}`);
await pool.end();
