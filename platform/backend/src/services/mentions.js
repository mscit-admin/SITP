// "@username" in notes and messages. The text is stored as written; who is meant is worked out from it.
import { permissionsOf, ROLES } from './access.js';

// Names in the text, lower case. "@sami." may be the user "sami." or "sami" at the end of a sentence: both are returned.
// An Arabic letter may stand right before it, as in "و@sami"; a Latin one may not, as in an email address.
export function mentionedNames(text) {
  const out = new Set();
  for (const [, n] of text.matchAll(/(?<![A-Za-z0-9_@./-])@([a-z0-9][a-z0-9._-]{1,49})/giu)) {
    for (let s = n.toLowerCase(); s.length > 1; s = s.slice(0, -1)) { out.add(s); if (!/[._-]$/.test(s)) break; }
  }
  return [...out].slice(0, 50);
}

// Active people of the project who are mentioned and whose role has `permission` (system administrators always do).
export async function mentionedUsers(db, projectId, text, permission) {
  const names = mentionedNames(text);
  if (!names.length) return [];
  const roles = [];
  for (const r of ROLES) if ((await permissionsOf(r)).includes(permission)) roles.push(r);
  return (await db.query(`SELECT u.id, u.username, u.full_name FROM users u LEFT JOIN project_members m ON m.user_id = u.id AND m.project_id = $1
    WHERE u.is_active AND u.username = ANY($2) AND (u.is_system_admin OR m.role = ANY($3))`, [projectId, names, roles])).rows;
}
