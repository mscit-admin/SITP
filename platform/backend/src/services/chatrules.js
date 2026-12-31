// What administrators decide about conversations: for everybody (settings key `chat`), and for one person (chat_users).
// What a role may do is in the permissions (services/access.js): chat.use, chat.post, channels.manage.
import { query } from '../db/pool.js';
import { getSettings } from './settings.js';

export const KEY = 'chat';
export const GROUPS_BY = ['admins', 'managers', 'everyone'];
export const ACCESS = ['normal', 'read', 'blocked'];
// groups_by: who makes groups (managers: of any project). change_minutes: how long one's own messages can be edited and
// deleted; 0: always.
export const DEFAULTS = { enabled: true, direct: true, groups_by: 'managers', change_minutes: 0 };
export const chatSettings = () => getSettings(KEY, DEFAULTS);

// The rules for one person never bind a system administrator; turning conversations off binds everyone.
// → { open: may read, write: may write, settings }
export async function chatOf(user, access) {
  const settings = await chatSettings();
  if (user.is_system_admin) access = 'normal';
  else if (access === undefined) access = (await query('SELECT access FROM chat_users WHERE user_id = $1', [user.id])).rows[0]?.access;
  access ??= 'normal';
  return { open: settings.enabled && access !== 'blocked', write: settings.enabled && access === 'normal', settings };
}
const CHAT = ['chat.use', 'chat.post', 'channels.manage'];
export const limited = (permissions, chat) => (chat.write ? permissions : permissions.filter(p => !CHAT.includes(p) || (chat.open && p === 'chat.use')));

// SQL: user `u` is not blocked
export const FREE = u => `(${u}.is_system_admin OR NOT EXISTS (SELECT 1 FROM chat_users z WHERE z.user_id = ${u}.id AND z.access = 'blocked'))`;
