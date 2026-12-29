import bcrypt from 'bcryptjs';
import { config } from '../config.js';

export const hashPassword = pw => bcrypt.hash(String(pw), config.security.bcryptRounds);
export const verifyPassword = (pw, hash) => bcrypt.compare(String(pw), hash);

// Compared against when the account does not exist, so both answers take the same time.
let dummy;
export const dummyHash = () => (dummy ??= bcrypt.hash('not-a-real-password', config.security.bcryptRounds));

const COMMON = new Set(['password', 'passw0rd', 'p@ssw0rd', 'qwerty', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'abc', 'abcd',
  'abcdef', 'admin', 'administrator', 'root', 'welcome', 'letmein', 'iloveyou', 'secret', 'changeme', 'default', 'test',
  'user', 'login', 'system', 'manager', 'libya', 'tripoli', 'ليبيا', 'مرحبا']);
const isCommon = p => {
  const base = p.toLowerCase().replace(/^[\p{N}\p{P}\p{S}\s]+|[\p{N}\p{P}\p{S}\s]+$/gu, '');
  return !base || COMMON.has(base) || /^(.)\1+$/u.test(base);
};

// → list of reasons (empty: accepted). min: the length the security policy asks for (services/policy.js).
export function checkPolicy(pw, { username = '', admin = false, min = admin ? 12 : 10 } = {}) {
  const p = String(pw ?? ''), out = [];
  if ([...p].length < min) out.push('too_short');
  if (Buffer.byteLength(p) > 72) out.push('too_long');          // bcrypt ignores everything after 72 bytes
  if (!/\p{L}/u.test(p) || !/\d/.test(p)) out.push('letters_digits');
  if (username && p.toLowerCase().includes(username.toLowerCase())) out.push('contains_username');
  if (isCommon(p)) out.push('common');
  return out;
}
