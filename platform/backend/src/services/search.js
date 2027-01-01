// The search of one person across everything they may see. What is found is decided in the statement that reads it, through
// the person's access at this moment and with the conditions of the pages: a row is here only if its page opens.
//   Text is compared as pmp_plain() does (migration 010). A stored text is not rewritten for that, which would cost ten times as much:
//   each word becomes a pattern that matches every way of writing it, and the same pattern marks the match in the answer.
import { query, tx } from '../db/pool.js';
import { rolesWith } from './access.js';
import { MY_CHANNELS, MY_GROUPS, MY_THREADS, takesPart } from './chat.js';
import { chatOf } from './chatrules.js';
import { numberOf } from './structure.js';

export const TYPES = ['project', 'task', 'file', 'note', 'message'];
export const EACH = 5, PAGE = 20, MAX_TEXT = 100, BUDGET = 3000;        // ms for all types together
const WORDS = 8, BEFORE = 50, AFTER = 130;                              // characters of a snippet around its match

// ---- what is looked for ----
const MARKS = '[\u064B-\u0652\u0640]*', SAME = { ا: 'اأإآ', ي: 'يى', ه: 'هة' };
const letter = c => (SAME[c] ? `[${SAME[c]}]` : /\d/.test(c) ? `[${c}${String.fromCharCode(0x660 + Number(c))}]` : c.replace(/[\\^$.*+?()[\]{}|]/, '\\$&')) + MARKS;
// a word after pmp_plain() → a regular expression that PostgreSQL (~*) and JavaScript (iu) read alike
const pattern = word => [...word].map(letter).join('');

// → { words: patterns, number, code }; words: none when there is nothing of two characters, and then only a number is found
export async function readSearch(q) {
  const plain = (await query('SELECT pmp_plain($1) AS s', [q])).rows[0].s;
  const words = [...new Set(plain.split(/\s+/).filter(Boolean))].slice(0, WORDS), { prefix = null, n: number = null } = numberOf(plain) ?? {};
  return { words: words.some(w => [...w].length > 1) ? words.sort((a, b) => b.length - a.length).map(pattern) : [], number, code: prefix, whole: plain.trim() };
}

// ---- parts: text, match, text, match, ...: every second one is a match ----
const marker = words => new RegExp(words.join('|') || '(?!)', 'giu');
export function parts(text, re) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (!m[0]) continue;
    out.push(text.slice(at, m.index), m[0]);
    at = m.index + m[0].length;
  }
  return [...out, text.slice(at)];
}
// The piece of a long text in which the most different words are found.
export function snippet(text, words) {
  const s = text.replace(/\s+/g, ' ').trim(), re = marker(words), found = [...s.matchAll(re)].slice(0, 200);
  const kinds = words.map(w => new RegExp(`^(?:${w})$`, 'iu')), kind = m => kinds.findIndex(k => k.test(m[0]));
  let best = found[0]?.index ?? 0, most = 0;
  for (const m of found) {
    const n = new Set(found.filter(x => x.index >= m.index && x.index + x[0].length <= m.index + AFTER).map(kind)).size;
    if (n > most) { most = n; best = m.index; }
  }
  let from = Math.max(0, best - BEFORE), to = Math.min(s.length, best + AFTER);
  if (from) from = Math.min(best, (s.indexOf(' ', from) + 1) || best);          // whole words
  if (to < s.length) { const space = s.lastIndexOf(' ', to); if (space > best) to = space; else if (/[\uDC00-\uDFFF]/.test(s[to])) to++; }
  const out = parts(s.slice(from, to), re);
  if (from) out[0] = '…' + out[0];
  if (to < s.length) out[out.length - 1] += '…';
  return out;
}

// ---- the types ----
// $1 the person, $2 whether a system administrator, $3 the roles with task.view; for messages, those with chat.use
const MINE = `FROM projects p LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1`;
const SEES_TASKS = '($2 OR pm.role = ANY($3))', IN_MINE = a => `${a}.project_id IN (SELECT p.id ${MINE} WHERE ${SEES_TASKS})`;
const PROJECT = `p.id AS project_id, p.code AS project_code, p.name_ar AS project_ar, p.name_en AS project_en, coalesce(p.status = 'archived', false) AS project_archived`;
const TASK = `JOIN tasks t ON t.project_id = y.project_id AND t.id = y.task_id`;
// not in the lists any more, but the page is there
const ABOVE = `JOIN components c ON c.project_id = t.project_id AND c.id = t.component_id JOIN groups g ON g.project_id = c.project_id AND g.id = c.group_id`;
const OLD = `coalesce(t.archived_at, c.archived_at, g.archived_at) IS NOT NULL AS archived`;

// pick({ has, add }) → { from, where, rank? }: has(...columns): every word is in one of them; rank: 0 first. Ids count up, so the
// newest has the greatest. show: the columns and joins of a found row y.
const SPEC = {
  project: { table: 'projects',
    pick: ({ has, add, whole }) => ({ from: MINE, id: 'p.id', where: `($2 OR pm.user_id IS NOT NULL) AND ${has('p.name_ar', 'p.name_en', 'p.code', `CASE WHEN ${SEES_TASKS} THEN p.description END`)}`,
      rank: `CASE WHEN pmp_plain(p.code) = ${add(whole)} THEN 0 WHEN ${has('p.name_ar', 'p.name_en', 'p.code')} THEN 1 ELSE 2 END` }),
    show: `y.id, y.code, y.name_ar, y.name_en, y.status = 'archived' AS archived, CASE WHEN s.rank = 2 THEN y.description END AS text`, joins: '' },
  task: { table: 'tasks',
    pick: ({ has, add, number, code }) => {
      const exact = number === null ? 'false' : `(t.number = ${add(number)} ${code === null ? '' : `AND t.project_id IN (SELECT id FROM projects WHERE pmp_plain(code) = ${add(code)})`})`;
      return { from: 'FROM tasks t', id: 't.id', where: `${IN_MINE('t')} AND (${exact} OR ${has('t.title_ar', 't.title_en', 't.description')})`,
        rank: `CASE WHEN ${exact} THEN 0 WHEN ${has('t.title_ar', 't.title_en')} THEN 1 ELSE 2 END` };
    },
    show: `t.id, t.number, t.title_ar, t.title_en, ${OLD}, CASE WHEN s.rank = 2 THEN t.description END AS text, t.updated_at AS at, (SELECT full_name FROM users u WHERE u.id = t.assignee_id) AS who, ${PROJECT}`,
    joins: `JOIN tasks t ON t.id = y.id ${ABOVE} JOIN projects p ON p.id = t.project_id` },
  file: { table: 'attachments',
    pick: ({ has }) => ({ from: 'FROM attachments a', id: 'a.id', where: `a.ready_at IS NOT NULL AND ${IN_MINE('a')} AND ${has('a.name')}` }),
    show: `y.id, y.name, y.ready_at AS at, u.full_name AS who, t.number, t.title_ar AS task_ar, t.title_en AS task_en, ${OLD}, ${PROJECT}`,
    joins: `${TASK} ${ABOVE} JOIN projects p ON p.id = y.project_id JOIN users u ON u.id = y.uploaded_by` },
  note: { table: 'task_notes',
    pick: ({ has }) => ({ from: 'FROM task_notes n', id: 'n.id', where: `${IN_MINE('n')} AND ${has('n.text')}` }),
    show: `y.id, y.text, y.at, y.by_name AS who, t.number, t.title_ar AS task_ar, t.title_en AS task_en, ${OLD}, ${PROJECT}`,
    joins: `${TASK} ${ABOVE} JOIN projects p ON p.id = y.project_id` },
  message: { table: 'messages',
    // a channel, a direct thread, and where the person takes part a private channel, from the message after which they joined
    pick: ({ has, part }) => ({ from: 'FROM messages x', id: 'x.id', where: `x.deleted_at IS NULL AND ${has('x.text')} AND (x.channel_id IN (SELECT c.id ${MY_CHANNELS})
      OR x.thread_id IN (SELECT d.id ${MY_THREADS} WHERE $1 IN (d.user_a, d.user_b)) ${part ? `OR EXISTS (SELECT 1 ${MY_GROUPS} AND g.id = x.group_id AND x.id > gm.from_id)` : ''})` }),
    show: `y.id, y.text, y.created_at AS at, u.full_name AS who, y.channel_id, c.name AS channel, c.is_general AS channel_general, y.group_id, g.name AS group_name, y.thread_id, o.full_name AS other,
      coalesce(c.archived_at, g.archived_at) IS NOT NULL AS archived, ${PROJECT}`,
    joins: `JOIN users u ON u.id = y.user_id LEFT JOIN channels c ON c.project_id = y.project_id AND c.id = y.channel_id LEFT JOIN chat_groups g ON g.id = y.group_id
      LEFT JOIN direct_threads d ON d.id = y.thread_id LEFT JOIN users o ON o.id = CASE WHEN d.user_a = $1 THEN d.user_b ELSE d.user_a END AND d.id IS NOT NULL
      LEFT JOIN projects p ON p.id = coalesce(y.project_id, g.project_id)` },
};
const TITLES = ['name_ar', 'name_en', 'title_ar', 'title_en', 'name'];

// before: { rank, id } of the last row of the page before. → { rows, next }
async function find(db, type, look, params, { before, limit }) {
  const add = v => '$' + params.push(v), { table, pick, show, joins } = SPEC[type];
  const word = look.words.map(w => add(w));
  const has = (...cols) => (word.length ? '(' + word.map(w => '(' + cols.map(c => `${c} ~* ${w}`).join(' OR ') + ')').join(' AND ') + ')' : 'false');
  const { from, where, id, rank } = pick({ ...look, has, add });
  const after = !before ? '' : rank ? `WHERE rank > ${add(before.rank)}::int OR (rank = ${add(before.rank)}::int AND id < ${add(before.id)})` : `WHERE id < ${add(before.id)}`;
  const rows = (await db.query(`SELECT s.rank, ${show} FROM (SELECT * FROM (SELECT ${id} AS id, ${rank ?? 1} AS rank ${from} WHERE ${where}) f ${after}
      ORDER BY ${rank ? 'rank, ' : ''}id DESC LIMIT ${limit + 1}) s JOIN ${table} y ON y.id = s.id ${joins} ORDER BY s.rank, s.id DESC`, params)).rows;
  const more = rows.length > limit, last = more && rows[limit - 1], re = marker(look.words);
  return { next: more ? `${last.rank}-${last.id}` : null, rows: rows.slice(0, limit).map(({ rank: r, text, ...x }) => ({ ...x,
    ...Object.fromEntries(TITLES.filter(k => x[k] !== undefined).map(k => [k, parts(x[k], re)])), ...(text ? { snippet: snippet(text, look.words) } : {}) })) };
}

// → { type: { rows, next, slow } } of all types, or of one. slow: it took too long and was given up; the others are still there.
export async function searchAll(user, look, { type, before } = {}) {
  const admin = user.is_system_admin, [tasks, chat, { open }, part] = await Promise.all([rolesWith('task.view'), rolesWith('chat.use'), chatOf(user), takesPart(user.id)]);
  const out = {}, end = Date.now() + BUDGET;
  for (const t of type ? [type] : TYPES) {
    out[t] = { rows: [], next: null };
    if (t === 'message' && !open || t !== 'task' && !look.words.length) continue;
    const left = Math.max(50, end - Date.now());
    try {
      out[t] = await tx(async db => {
        // just-in-time compiling takes longer than it saves here
        await db.query(`SET LOCAL statement_timeout = ${left}; SET LOCAL jit = off`);
        return find(db, t, { ...look, part }, [user.id, admin, t === 'message' ? chat : tasks], { before, limit: type ? PAGE : EACH });
      });
    } catch (e) { if (e.code !== '57014') throw e; out[t].slow = true; }
  }
  return out;
}

// One search of a person at a time, the next waits: however fast someone types, they use one connection. One nobody waits for
// any more when its turn comes is left out. gone(): whether the browser has left. → null then
const lines = new Map();
export async function inTurn(userId, gone, fn) {
  const before = lines.get(userId), mine = (async () => { await before?.catch(() => {}); return gone() ? null : fn(); })();
  lines.set(userId, mine);
  try { return await mine; } finally { if (lines.get(userId) === mine) lines.delete(userId); }
}
