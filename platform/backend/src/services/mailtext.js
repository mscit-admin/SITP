// The words and the look of the emails. Plain tables and inline styles: mail programs know little more.
import { config } from '../config.js';

const TEXT = {
  ar: {
    general: 'عام', and: '، ', due: 'الاستحقاق', open: 'فتح في المنصة', all: 'كل التنبيهات', more: 'وتنبيهات أخرى: {n}', hello: 'مرحبًا {name}،',
    news_n: 'تنبيهات جديدة: {n}', digest: 'ملخص اليوم', digest_n: 'ملخص اليوم: {n}', digest_intro: 'ما لم تقرأه بعد من أخبار مشاريعك.',
    why: 'تصلك هذه الرسالة لأن لك حسابًا في {app}.', choose: 'اختر ما يصلك بالبريد',
    invite: 'حسابك في {app}', invite_intro: 'أُنشئ لك حساب في {app}. اسم المستخدم: {username}', invite_button: 'اختيار كلمة المرور',
    invite_by: 'دعاك {by} إلى {app}. اسم المستخدم: {username}', invite_to: 'المشروع: {project}. دورك: {role}.', invite_one: 'دعوة إلى {project}', project_added: 'أضافك {who} إلى {project} بدور {role}', project_added_0: 'أُضفت إلى {project} بدور {role}',
    role_manager: 'مدير مشروع', role_member: 'عضو', role_observer: 'مراقب', role_client: 'عميل', role_admin: 'مدير النظام',
    password: 'كلمة مرور جديدة في {app}', password_intro: 'أرسل إليك مدير النظام رابطًا لاختيار كلمة مرور جديدة. اسم المستخدم: {username}. تبقى كلمتك الحالية صالحة حتى تختار غيرها.', password_button: 'اختيار كلمة مرور جديدة',
    forgot: 'طلب كلمة مرور جديدة في {app}', forgot_intro: 'طلب أحدهم كلمة مرور جديدة لحسابك. اسم المستخدم: {username}. إن كنت أنت من طلبها فاختر كلمة مرور جديدة من الزر.', forgot_button: 'اختيار كلمة مرور جديدة',
    forgot_note: 'إن لم تطلبها فتجاهل هذه الرسالة، ولن يتغير شيء: كلمتك الحالية تبقى صالحة. يعمل الرابط مرة واحدة حتى {until}. لا ترسله إلى أحد.',
    link_note: 'يعمل الرابط مرة واحدة حتى {until}. لا ترسله إلى أحد. إن لم تكن تتوقع هذه الرسالة فأبلغ مدير النظام.', copy: 'إن لم يعمل الزر فانسخ هذا العنوان إلى المتصفح:',
    test: 'رسالة تجريبية من {app}', test_intro: 'وصلت هذه الرسالة، فإعدادات البريد تعمل.', test_button: 'فتح المنصة',
    mention: 'إشارة إليك من {who} في {key}', chat_mention: 'إشارة إليك من {who} في قناة {channel}', group_mention: 'إشارة إليك من {who} في القناة الخاصة {group}',
    note: 'ملاحظة جديدة من {who} على {key}', notes: 'ملاحظات جديدة على {key}: {n}، آخرها من {who}', change: 'تغيير من {who} في {key}: {what}', changes: 'تغييرات في {key}: {n}، آخرها من {who}. شملت: {what}',
    archived: 'أُرشفت {key} بواسطة {who}', restored: 'استُعيدت {key} بواسطة {who}', assigned: 'أُسندت إليك {key} من {who}', assigned_0: 'أُسندت إليك {key}',
    request_asked: 'طلب موافقة من {who} على تغيير في {key}', request_approved: 'وافق {who} على تغييرك في {key}', request_rejected: 'رفض {who} تغييرك في {key}',
    leave_asked: 'طلب إجازة من {who}: {from} – {to}', leave_approved: 'وافق {who} على إجازتك: {from} – {to}', leave_rejected: 'رفض {who} طلب إجازتك: {from} – {to}', leave_cancelled: 'ألغى {who} إجازتك: {from} – {to}',
    due_soon: 'يقترب موعد {key}', overdue: 'تأخرت {key}', milestone_due_soon: 'يقترب موعد معلم', milestone_overdue: 'تأخر معلم',
    f_percent: 'الإنجاز', f_test_status: 'حالة الاختبار', f_review_status: 'حالة المراجعة', f_assignee_id: 'المسؤول', f_planned_start: 'البدء المخطط', f_planned_due: 'الاستحقاق', f_priority: 'الأولوية',
    f_board_column: 'عمود اللوحة', f_checklist: 'قائمة التحقق', f_files: 'ملف جديد', f_archived: 'الأرشفة', f_restored: 'الاستعادة',
  },
  en: {
    general: 'General', and: ', ', due: 'Due', open: 'Open in the platform', all: 'All notifications', more: 'More notifications: {n}', hello: 'Hello {name},',
    news_n: '{n} new notifications', digest: 'Daily summary', digest_n: 'Daily summary: {n}', digest_intro: 'The news of your projects that you have not read yet.',
    why: 'You get this email because you have an account in {app}.', choose: 'Choose what you get by email',
    invite: 'Your account in {app}', invite_intro: 'An account was created for you in {app}. Your username: {username}', invite_button: 'Choose a password',
    invite_by: '{by} invited you to {app}. Your username: {username}', invite_to: 'Project: {project}. Your role: {role}.', invite_one: 'Invitation to {project}', project_added: '{who} added you to {project} as {role}', project_added_0: 'You were added to {project} as {role}',
    role_manager: 'project manager', role_member: 'member', role_observer: 'observer', role_client: 'client', role_admin: 'system administrator',
    password: 'New password in {app}', password_intro: 'An administrator sent you a link to choose a new password. Your username: {username}. Your current password works until you choose another.', password_button: 'Choose a new password',
    forgot: 'New password requested in {app}', forgot_intro: 'Someone asked for a new password for your account. Your username: {username}. If it was you, choose a new password with the button.', forgot_button: 'Choose a new password',
    forgot_note: 'If it was not you, ignore this email and nothing changes: your current password still works. The link works once, until {until}. Do not send it to anyone.',
    link_note: 'The link works once, until {until}. Do not send it to anyone. If you did not expect this email, tell your administrator.', copy: 'If the button does not work, copy this address to your browser:',
    test: 'Test email from {app}', test_intro: 'This email arrived, so the email settings work.', test_button: 'Open the platform',
    mention: '{who} mentioned you in {key}', chat_mention: '{who} mentioned you in the channel {channel}', group_mention: '{who} mentioned you in the private channel {group}',
    note: '{who} wrote a note on {key}', notes: '{n} new notes on {key}, the latest by {who}', change: '{who} changed {key}: {what}', changes: '{n} changes in {key}, the latest by {who}. Changed: {what}',
    archived: '{who} archived {key}', restored: '{who} restored {key}', assigned: '{who} assigned {key} to you', assigned_0: '{key} was assigned to you',
    request_asked: '{who} asks you to approve a change in {key}', request_approved: '{who} approved your change in {key}', request_rejected: '{who} rejected your change in {key}',
    leave_asked: '{who} asks for leave: {from} – {to}', leave_approved: '{who} approved your leave: {from} – {to}', leave_rejected: '{who} rejected your request for leave: {from} – {to}', leave_cancelled: '{who} cancelled your leave: {from} – {to}',
    due_soon: '{key} is due soon', overdue: '{key} is overdue', milestone_due_soon: 'A milestone is due soon', milestone_overdue: 'A milestone is overdue',
    f_percent: 'progress', f_test_status: 'test status', f_review_status: 'review status', f_assignee_id: 'assignee', f_planned_start: 'planned start', f_planned_due: 'due date', f_priority: 'priority',
    f_board_column: 'board column', f_checklist: 'checklist', f_files: 'new file', f_archived: 'archived', f_restored: 'restored',
  },
};
export const texts = TEXT;                                // the tests compare the two

export const APP = { ar: 'منصة إدارة المشاريع البرمجية', en: 'Software Projects Platform' };
const clean = v => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim();
const plain = s => s.replace(/[\u2066-\u2069]/g, '');
const esc = s => plain(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const wall = (lang, at, opts) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB', { timeZone: config.timeZone, ...opts }).format(at);

function shell({ lang, brand, base }, { subject, intro, items = [], note, button, address, footer = false }) {
  const app = clean(brand['name_' + lang]) || APP[lang], T = TEXT[lang], side = lang === 'ar' ? 'right' : 'left';
  // values keep their own direction inside the sentence
  const t = (k, v = {}) => T[k].replace(/\{(\w+)\}/g, (_, x) => (x === 'n' ? v.n : `\u2068${clean(x === 'app' ? app : v[x])}\u2069`));
  const say = x => (x ? t(...x) : ''), font = `font-family:Cairo,'Segoe UI',Tahoma,Arial,sans-serif`, bdi = s => `<bdi>${esc(s)}</bdi>`;
  // each isolated value becomes a <bdi>, which mail programs understand better than the characters
  const html = s => s.split(/(\u2068[^\u2069]*\u2069)/).map(p => (p.startsWith('\u2068') ? bdi(p) : esc(p))).join('');
  const rows = items.map(i => `<tr><td style="padding:12px 0;border-top:1px solid #e8e8e8;text-align:${side}"><a href="${esc(i.url)}" style="color:#171717;font-weight:bold;text-decoration:none">${html(say(i.title))}</a>${
    i.name ? `<div dir="auto" style="text-align:${side}">${esc(clean(i.name))}</div>` : ''}<div style="color:#666666;font-size:13px">${[i.place && bdi(clean(i.place)), i.due && `${esc(T.due)}: ${bdi(i.due)}`].filter(Boolean).join(' · ')}</div></td></tr>`).join('');
  return {
    name: app, subject: clean(plain(say(subject))),
    text: plain([...intro.map(say), ...items.map(i => [`- ${say(i.title)}`, i.name && `  ${clean(i.name)}`, `  ${[clean(i.place), i.due && `${T.due}: ${i.due}`].filter(Boolean).join(' · ')}`, `  ${i.url}`].filter(x => x?.trim()).join('\n')),
      note && say(note), `${say(button)}: ${address}`, footer && `${say(['why'])}\n${T.choose}: ${base}/profile#email`].filter(Boolean).join('\n\n')) + '\n',
    html: `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#f3f3f3;${font}"><table role="presentation" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f3f3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;${font};font-size:15px;line-height:1.7;color:#171717">
<tr><td style="padding:16px 24px;border-top:4px solid ${esc(brand.color)};font-weight:bold;text-align:${side}">${esc(app)}</td></tr>
<tr><td style="padding:0 24px 20px;text-align:${side}">${intro.map(x => `<p style="margin:0 0 12px">${html(say(x))}</p>`).join('')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:1.7">${rows}</table>
<p style="margin:16px 0"><a href="${esc(address)}" style="display:inline-block;background:${esc(brand.color)};color:#ffffff;text-decoration:none;font-weight:bold;padding:9px 18px;border-radius:8px">${esc(say(button))}</a></p>${
  note ? `<p style="margin:0 0 12px;color:#666666;font-size:13px">${html(say(note))}</p><p style="margin:0;color:#666666;font-size:13px">${esc(T.copy)}<br><span dir="ltr" style="word-break:break-all">${esc(address)}</span></p>` : ''}</td></tr></table>
${footer ? `<p style="max-width:560px;margin:14px auto 0;color:#666666;font-size:12px;${font}">${html(say(['why']))} <a href="${esc(base)}/profile#email" style="color:#666666">${esc(T.choose)}</a></p>` : ''}
</td></tr></table></body></html>`,
  };
}

// One notification of listNotifications() → what the email says of it. No text of a message or a note: only who and where.
function item(n, lang, base) {
  const T = TEXT[lang], many = n.times > 1, first = n.fields?.[0], pick = k => n[`${k}_${lang}`] || n[`${k}_ar`];
  const v = { who: n.actor, key: `${n.project_code}-${n.number}`, n: n.times, what: (n.fields ?? []).map(f => T['f_' + f] ?? f).join(T.and), channel: n.channel_general ? T.general : n.channel, group: n.group_name, project: pick('project'), role: T['role_' + n.my_role] };
  if (n.kind.startsWith('leave')) {
    const day = d => wall(lang, new Date(d + 'T12:00:00Z'), { dateStyle: 'medium', timeZone: 'UTC' });
    return { title: [n.leave_status === 'cancelled' ? 'leave_cancelled' : n.kind, { who: n.actor, from: day(n.first_day), to: day(n.last_day) }], url: `${base}/attendance${n.kind === 'leave_asked' ? '/team' : ''}` };
  }
  const title = n.kind === 'note' ? (many ? 'notes' : 'note') : n.kind === 'change' ? (many ? 'changes' : ['archived', 'restored'].includes(first) ? first : 'change') : ['assigned', 'project_added'].includes(n.kind) && !n.actor ? n.kind + '_0' : n.kind;
  const path = n.kind === 'chat_mention' ? `/chat/c/${n.channel_id}?m=${n.message_id}` : n.kind === 'group_mention' ? `/chat/g/${n.group_id}?m=${n.message_id}`
    : n.kind === 'project_added' ? `/projects/${n.project_id}` : n.kind === 'request_asked' ? `/projects/${n.project_id}/approvals` : n.number ? `/projects/${n.project_id}/task/${n.number}` : `/projects/${n.project_id}/schedule`;
  return { title: [title, v], name: pick('name'), place: n.kind === 'project_added' ? n.project_code : pick('project'), url: base + path, due: n.due && wall(lang, new Date(n.due + 'T12:00:00Z'), { dateStyle: 'medium', timeZone: 'UTC' }) };
}

const nameOf = (p, lang) => p['name_' + lang] || p.name_ar;
const SHOWN = 20;
// ctx: { lang, brand, base }, for each of the emails
export function newsMail(ctx, user, list, digest = false) {
  const items = list.slice(0, SHOWN).map(n => item(n, ctx.lang, ctx.base)), one = !digest && list.length === 1, n = list.length;
  return shell(ctx, { subject: digest ? ['digest_n', { n }] : one ? items[0].title : ['news_n', { n }], intro: [['hello', { name: user.full_name }], ...(digest ? [['digest_intro']] : []), ...(n > SHOWN ? [['more', { n: n - SHOWN }]] : [])],
    items, button: [one ? 'open' : 'all'], address: one ? items[0].url : ctx.base + '/notifications', footer: true });
}
export const linkMail = (ctx, user, kind, token, until, { by, to = [] } = {}) => shell(ctx, { subject: to.length === 1 ? ['invite_one', { project: nameOf(to[0], ctx.lang) }] : [kind],
  intro: [['hello', { name: user.full_name }], [kind === 'invite' && by ? 'invite_by' : kind + '_intro', { username: user.username, by }], ...to.map(p => ['invite_to', { project: nameOf(p, ctx.lang), role: TEXT[ctx.lang]['role_' + p.role] }])], button: [kind + '_button'],
  note: [kind === 'forgot' ? 'forgot_note' : 'link_note', { until: wall(ctx.lang, until, { dateStyle: 'medium', timeStyle: 'short' }) }], address: `${ctx.base}/set-password#${token}` });
export const testMail = ctx => shell(ctx, { subject: ['test'], intro: [['test_intro']], button: ['test_button'], address: ctx.base });
