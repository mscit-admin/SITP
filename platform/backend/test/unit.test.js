import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { assertConfig, config } from '../src/config.js';
import { checkPolicy } from '../src/services/passwords.js';
import { rollUp, weighted } from '../src/services/progress.js';
import { base32Encode, totp, verifyTotp } from '../src/services/totp.js';
import { messages as base } from '../../frontend/src/i18n/messages.js';

// the same merge as i18n/index.jsx
const parts = await Promise.all(['admin', 'task', 'talk'].flatMap(d => {
  const dir = new URL(`../../frontend/src/i18n/${d}/`, import.meta.url);
  return fs.readdirSync(dir).map(f => import(new URL(f, dir).href));
}));
const messages = { ar: Object.assign({}, base.ar, ...parts.map(p => p.ar)), en: Object.assign({}, base.en, ...parts.map(p => p.en)) };

test('weighted progress: relative weights; empty and zero-weight parts are left out', () => {
  assert.equal(weighted([{ weight: 1, pct: 100 }, { weight: 3, pct: 0 }]), 25);
  assert.equal(weighted([{ weight: 1, pct: 40 }, { weight: 5, pct: null }, { weight: 0, pct: 100 }]), 40);
  assert.equal(weighted([]), null);
});

test('roll-up: groups follow their live components, archived parts never count', () => {
  const r = rollUp([{ id: 1, weight: 1 }, { id: 2, weight: 1 }, { id: 3, weight: 9, archived_at: 'x' }],
    [{ id: 10, group_id: 1, weight: 1 }, { id: 11, group_id: 1, weight: 1, archived_at: 'x' }, { id: 20, group_id: 2, weight: 1 }, { id: 30, group_id: 3, weight: 1 }],
    [{ component_id: 10, tasks: 2, done: 1, pct: 50 }, { component_id: 11, tasks: 4, done: 4, pct: 100 }, { component_id: 20, tasks: 1, done: 0, pct: 10 }, { component_id: 30, tasks: 9, done: 9, pct: 100 }]);
  assert.equal(r.groups[0].pct, 50);
  assert.deepEqual([r.pct, r.tasks, r.done], [30, 3, 1]);
});

test('TOTP: RFC 6238 vectors and the drift window', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(totp(secret, 59_000), '287082');
  assert.equal(totp(secret, 1111111109_000), '081804');
  assert.equal(verifyTotp(secret, '287082', { time: 59_000 + 30_000 }), 1);
  assert.equal(verifyTotp(secret, '287082', { time: 59_000 + 90_000 }), null);
});

test('password policy', () => {
  assert.deepEqual(checkPolicy('Nightjar-2026q', { username: 'ali' }), []);
  assert.deepEqual(checkPolicy('Password2026!'), ['common']);
  assert.ok(checkPolicy('short1').includes('too_short'));
  assert.ok(checkPolicy('Nightjar-26', { admin: true }).includes('too_short'));
  assert.ok(checkPolicy('xx-ahmed-2026', { username: 'ahmed' }).includes('contains_username'));
});

test('weak or insecure configuration is refused', () => {
  const c = { ...config, appSecret: 'k8F2mQ9xT4vB7nL1pR6sW3yZ5cD0gH8j', env: 'production', session: { secure: true }, security: { bcryptRounds: 12 }, mfa: { mode: 'admins' } };
  assertConfig(c);
  assert.throws(() => assertConfig({ ...c, appSecret: 'short' }), /APP_SECRET/);
  assert.throws(() => assertConfig({ ...c, appSecret: 'a'.repeat(50) }), /APP_SECRET/);
  assert.throws(() => assertConfig({ ...c, session: { secure: false } }), /COOKIE_SECURE/);
  assert.throws(() => assertConfig({ ...c, mfa: { mode: 'offf' } }), /MFA_MODE/);
});

const read = d => fs.readdirSync(new URL(d, import.meta.url)).map(f => fs.readFileSync(new URL(d + '/' + f, import.meta.url), 'utf8')).join('\n');

test('both languages have the same keys, and every error code of the server has a message', () => {
  for (const m of [{ ar: base.ar, en: base.en }, ...parts]) assert.deepEqual(Object.keys(m.ar).sort(), Object.keys(m.en).sort());
  const src = read('../src/routes') + read('../src/services') + read('../src/middleware') + read('../src/utils');
  const codes = new Set([...src.matchAll(/(?:bad|conflict|notFound|HttpError)\((?:\d+, )?(?:\w+ \? )?'([a-z0-9_]+)'(?: : '([a-z0-9_]+)')?/g)].flatMap(m => [m[1], m[2]]).filter(Boolean));
  for (const m of src.matchAll(/(?:_key|_pkey|taken|error): '([a-z_]+)'/g)) codes.add(m[1]);
  for (const c of ['project_not_found', 'invalid_credentials', 'already_archived', 'not_archived', 'code_taken', 'already_member', 'invalid_code', 'wrong_password']) assert.ok(codes.has(c), 'the scan misses ' + c);
  for (const l of ['group', 'component', 'task']) codes.add(l + '_not_found');
  codes.add('forbidden').add('network');
  assert.deepEqual([...codes].filter(c => !messages.en['err_' + c]), []);
});

test('every query on project data names project_id', () => {
  for (const f of ['services/structure.js', 'services/plan.js', 'services/columns.js', 'services/checklist.js', 'services/labels.js', 'services/filters.js', 'services/copy.js', 'services/requests.js', 'services/calendar.js', 'routes/members.js', 'routes/workingdays.js', 'routes/projects.js']) {
    // ${...} parts are flattened first (they may hold templates of their own); a table chosen at run time counts as `tasks`
    const src = fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8')
      .replace(/\$\{(?:[^{}`]|`[^`]*`|\{[^}]*\})*\}/g, m => (/^\$\{(table\}|LEVELS)/.test(m) ? 'tasks' : '?'));
    const statements = [...src.matchAll(/`([^`]*)`|'((?:SELECT|INSERT|UPDATE|DELETE)[^']*)'/g)].map(m => m[1] ?? m[2])
      .filter(s => /\b(FROM|JOIN|INTO|UPDATE)\s+(groups|components|tasks|task_notes|project_members|milestones|task_dependencies|project_snapshots|board_columns|checklist_items|labels|task_labels|attachments|attachment_parts|change_requests|saved_filters|filter_defaults|project_weeks|project_days)\b/.test(s));
    assert.ok(statements.length > 1, f);
    for (const s of statements) assert.match(s, /project_id/, `${f}: ${s}`);
  }
});
