const ROLES = ['manager', 'member', 'observer', 'client'];
// the audit trail names one cell of the permissions table: field_member:task.approve
const cells = (roles, perms) => Object.fromEntries(ROLES.flatMap((r, i) => Object.entries(perms).map(([p, l]) => [`field_${r}:${p}`, `${roles[i]}: ${l}`])));

const permsAr = {
  'project.view': 'رؤية المشروع ونسبة تقدّمه', 'task.view': 'رؤية المهام والأعضاء والجدول الزمني', 'task.progress': 'تحديث مهامه وكتابة الملاحظات', 'task.progress.any': 'تحديث كل المهام',
  'task.approve': 'اعتماد المهام', 'structure.edit': 'تعديل الهيكل والمهام وإسنادها', 'time.set': 'إدارة المعالم', 'members.manage': 'إدارة الأعضاء', 'members.invite': 'دعوة أشخاص جدد بالبريد', 'project.manage': 'إعدادات المشروع',
  'report.export': 'التقارير وملفات Excel', 'audit.view': 'رؤية سجل المشروع', 'chat.use': 'قراءة المحادثات', 'chat.post': 'الكتابة في القنوات', 'channels.manage': 'إدارة القنوات', 'managers.appoint': 'تعيين مدراء المشروع وإزالتهم',
};
const permsEn = {
  'project.view': 'See the project and its progress', 'task.view': 'See tasks, members and schedule', 'task.progress': 'Update own tasks and write notes', 'task.progress.any': 'Update every task',
  'task.approve': 'Approve tasks', 'structure.edit': 'Edit and assign tasks and structure', 'time.set': 'Manage milestones', 'members.manage': 'Manage members', 'members.invite': 'Invite new people by email', 'project.manage': 'Project settings',
  'report.export': 'Reports and Excel files', 'audit.view': 'See the project audit', 'chat.use': 'Read conversations', 'chat.post': 'Write in channels', 'channels.manage': 'Manage channels', 'managers.appoint': 'Appoint and remove project managers',
};
const prefix = (p, o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [p + k, v]));

export const ar = {
  ...prefix('perm_', permsAr), ...cells(['مدير مشروع', 'عضو', 'مراقب', 'عميل'], permsAr),
  ...prefix('permd_', {
    'task.progress': 'نسبة الإنجاز والاختبار والمراجعة للمهام المسندة إليه، وملاحظات على كل المهام', 'task.progress.any': 'أيضًا المهام المسندة إلى غيره', 'task.approve': 'اعتماد مهمة أو طلب تعديلها أو إعادة فتحها',
    'structure.edit': 'إضافة وتعديل وأرشفة المجموعات والمكوّنات والمهام، والإسناد والتواريخ والاعتماديات', 'members.manage': 'إضافة وإزالة أعضاء أدوارهم لا تزيد صلاحياتها على صلاحياته', 'members.invite': 'ينشئ حسابًا في المنصة لمن ليس له حساب، ويضيفه إلى المشروع نفسه فقط', 'project.manage': 'الاسم والتواريخ والحالة، ومنها الأرشفة، وأعمدة اللوحة',
  }),
  permissions_intro: 'تسري هذه الصلاحيات على كل المشاريع، من الطلب التالي مباشرةً.', permissions_admin: 'لمدير النظام كل الصلاحيات في كل المشاريع.', permission: 'الصلاحية',
  perm_always: 'دائمًا', perm_never: 'غير متاح', perm_changed: 'مختلف عن الافتراضي', perm_default_on: 'الافتراضي: ممنوحة', perm_default_off: 'الافتراضي: غير ممنوحة', perm_differs_n: 'مختلف عن الافتراضي: {n}', perm_all_default: 'كل الصلاحيات على وضعها الافتراضي.',
  perm_linked: 'بعض الصلاحيات يعتمد على غيره، فيتغير معه تلقائيًا.', perm_unsaved: 'تغييرات لم تُحفظ: {n}', discard: 'تجاهل التغييرات',
  restore_defaults: 'استعادة الافتراضي', restore_defaults_ask: 'استعادة الصلاحيات الافتراضية؟', restore_defaults_note: 'تعود كل الأدوار إلى صلاحياتها الأصلية في كل المشاريع فورًا.',
  err_permission_fixed: 'صلاحية ثابتة لا تتغير: {field}', err_permission_needs: 'هذه الصلاحية تحتاج صلاحية أخرى غير ممنوحة للدور نفسه: {field}. حدّث الصفحة ثم أعد المحاولة.',
  err_own_membership: 'لا يمكنك تغيير عضويتك أو إزالتها بنفسك', err_role_above_own: 'لهذا الدور صلاحيات ليست لديك، فلا يمكنك منحه أو تغييره',
  search_users: 'ابحث بالاسم أو البريد أو الرقم الوظيفي أو الهاتف…', only_admins: 'مدراء النظام فقط', only_no_2fa: 'بلا تحقق بخطوتين فقط', account_state: 'حالة الحساب', no_users_found: 'لا يوجد مستخدم مطابق', users_n: 'المستخدمون: {n}',
  user_account: 'بيانات الحساب', created_on: 'تاريخ الإنشاء', in_projects: 'المشاريع', assigned_n: 'المهام المسندة', no_memberships: 'ليس عضوًا في أي مشروع.', admin_sees_all: 'مدير النظام يصل إلى كل المشاريع، وتبقى العضوية لإسناد المهام إليه.',
  disabled_no_add: 'الحساب معطّل، فلا يمكن إضافته إلى مشروع.', add_to_project: 'إضافة إلى مشروع', choose_project: 'اختر مشروعًا', no_more_projects: 'لا توجد مشاريع أخرى لإضافته إليها.',
  role_change_ask: 'تغيير دور {name} إلى «{role}»؟', role_change_note: 'لا تُسند المهام إلى هذا الدور. المهام التي ستصبح بلا مسؤول: {n}', change_role: 'تغيير الدور', remove_from_ask: 'إزالة {name} من «{project}»؟',
};
export const en = {
  ...prefix('perm_', permsEn), ...cells(['Project manager', 'Member', 'Observer', 'Client'], permsEn),
  ...prefix('permd_', {
    'task.progress': 'Progress, test and review status of the tasks assigned to them, and notes on every task', 'task.progress.any': 'Also the tasks assigned to others', 'task.approve': 'Approve a task, ask for changes, or reopen it',
    'structure.edit': 'Add, edit and archive groups, components and tasks; assignees, dates and dependencies', 'members.manage': 'Add and remove members whose role may do no more than they may', 'members.invite': 'Makes an account on the platform for someone who has none, and adds them to that project only', 'project.manage': 'Name, dates, status (archiving included) and board columns',
  }),
  permissions_intro: 'These permissions apply to every project, from the next request.', permissions_admin: 'System administrators have every permission in every project.', permission: 'Permission',
  perm_always: 'Always', perm_never: 'Not available', perm_changed: 'Differs from the default', perm_default_on: 'Default: granted', perm_default_off: 'Default: not granted', perm_differs_n: 'Different from the default: {n}', perm_all_default: 'Every permission is at its default.',
  perm_linked: 'Some permissions depend on others and change with them.', perm_unsaved: 'Unsaved changes: {n}', discard: 'Discard changes',
  restore_defaults: 'Restore defaults', restore_defaults_ask: 'Restore the default permissions?', restore_defaults_note: 'Every role gets its original permissions back in every project at once.',
  err_permission_fixed: 'This permission is fixed: {field}', err_permission_needs: 'This permission needs another one the role does not have: {field}. Refresh the page and try again.',
  err_own_membership: 'You cannot change or remove your own membership', err_role_above_own: 'This role has permissions you do not have, so you cannot give or change it',
  search_users: 'Name, email, employee number, phone…', only_admins: 'System administrators only', only_no_2fa: 'Two-step verification off only', account_state: 'Account state', no_users_found: 'No matching user', users_n: 'Users: {n}',
  user_account: 'Account', created_on: 'Created', in_projects: 'Projects', assigned_n: 'Assigned tasks', no_memberships: 'Not a member of any project.', admin_sees_all: 'A system administrator reaches every project; membership is what allows assigning tasks to them.',
  disabled_no_add: 'The account is disabled, so it cannot be added to a project.', add_to_project: 'Add to a project', choose_project: 'Choose a project', no_more_projects: 'There are no other projects to add them to.',
  role_change_ask: 'Change the role of {name} to “{role}”?', role_change_note: 'This role cannot have tasks. Tasks that will have no assignee: {n}', change_role: 'Change role', remove_from_ask: 'Remove {name} from “{project}”?',
};
