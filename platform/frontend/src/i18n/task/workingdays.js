export const ar = {
  wd_title: 'أيام العمل', wd_layers: 'تُحسب المدد والتأخير بأيام العمل، وتتحدد على ثلاث مراتب: تقويم المؤسسة لكل المشاريع، ثم أيام المشروع إن كانت له أيام خاصة، ثم أيام الراحة المتفق عليها مع شخص في هذا المشروع. العطلات الرسمية والأيام الاستثنائية تسري على الجميع.',
  wd_now: 'يُعاد حساب المواعيد فور أي تغيير.', wd_source: 'أيام العطلة الأسبوعية', wd_org: 'أيام المؤسسة ({days})', wd_own: 'أيام خاصة بالمشروع', wd_every: 'عمل كل أيام الأسبوع',
  wd_exceptions: 'أيام استثنائية', wd_exceptions_d: 'يوم راحة إضافي للمشروع، أو يوم يعمل فيه المشروع مع أنه عطلة.', wd_add: 'إضافة يوم', wd_none: 'لا توجد أيام استثنائية', wd_kind: 'النوع', wd_off: 'يوم راحة', wd_works: 'يوم عمل',
  wd_works_on: 'عمل في عطلة: {name}', wd_remove_ask: 'إزالة {day} من الأيام الاستثنائية؟', wd_works_d: 'يعمل المشروع كله في هذا اليوم، ومنهم من اتُّفق معه على أن يكون يوم راحته.',
  wd_project: 'أيام العطلة الأسبوعية في هذا المشروع: {days}. قد يُتفق مع شخص على أيام أخرى، فتُحسب مهامه بها.', wd_person_off: 'الراحة: {days}', wd_edit: 'أيام الراحة', wd_edit_of: 'أيام الراحة: {name}',
  wd_as_project: 'أيام المشروع ({days})', wd_agreed: 'أيام متفق عليها', wd_agreed_d: 'تحل محل أيام المشروع لهذا الشخص في هذا المشروع وحده، وتُحسب مهامه بها. العطلات الرسمية والأيام الاستثنائية تسري عليه أيضًا.',
  wd_by_person: 'حسب أيام الراحة المتفق عليها مع \u2068{name}\u2069: {days}', wd_by_project: 'حسب أيام العمل الخاصة بالمشروع', wd_tip: 'راحة \u2068{name}\u2069: {days}',
  wd_admin: 'مشاريع لها أيام خاصة بها أو متفق عليها مع بعض أعضائها: {n}. يغيّرها مدير المشروع من إعداداته وصفحة أعضائه.', wd_audit_org: 'أيام المؤسسة', wd_audit_project: 'أيام المشروع',
  field_agreed_weekend: 'أيام الراحة المتفق عليها', field_agreed_weeks: 'أعضاء بأيام راحة متفق عليها', ent_day_off: 'يوم راحة', ent_worked_day: 'يوم عمل استثنائي',
  err_already_working: 'المشروع يعمل أصلًا في هذه الأيام', err_day_exists: 'يوجد يوم استثنائي مسجّل ضمن هذه الفترة', err_agreed_not_worker: 'يُتفق على أيام الراحة مع المديرين والأعضاء فقط، فالمهام تُسند إليهم وحدهم',
};
export const en = {
  wd_title: 'Working days', wd_layers: 'Durations and delays count working days, which are set in three layers: the calendar of the organisation for all projects, then the days of the project if it has its own, then the days off agreed with a person for this project. Public holidays and exceptions hold for everybody.',
  wd_now: 'Every change recalculates the schedule at once.', wd_source: 'Weekly days off', wd_org: 'Those of the organisation ({days})', wd_own: 'The project\'s own', wd_every: 'works every day of the week',
  wd_exceptions: 'Exceptions', wd_exceptions_d: 'An extra day off for the project, or a day the project works although it would be off.', wd_add: 'Add a day', wd_none: 'No exceptions', wd_kind: 'Kind', wd_off: 'Day off', wd_works: 'Working day',
  wd_works_on: 'Working on a holiday: {name}', wd_remove_ask: 'Remove {day} from the exceptions?', wd_works_d: 'The whole project works on this day, also people for whom it is an agreed day off.',
  wd_project: 'Weekly days off in this project: {days}. Other days may be agreed with a person, and their tasks are counted with those.', wd_person_off: 'Off: {days}', wd_edit: 'Days off', wd_edit_of: 'Days off: {name}',
  wd_as_project: 'Those of the project ({days})', wd_agreed: 'Agreed days', wd_agreed_d: 'They replace the days of the project for this person, in this project only, and their tasks are counted with them. Public holidays and exceptions hold for them too.',
  wd_by_person: 'By the days off agreed with \u2068{name}\u2069: {days}', wd_by_project: 'By the project\'s own working days', wd_tip: 'Days off of \u2068{name}\u2069: {days}',
  wd_admin: 'Projects with days of their own, or agreed with some of their members: {n}. The project manager changes them in the settings and on the members page of the project.', wd_audit_org: 'those of the organisation', wd_audit_project: 'those of the project',
  field_agreed_weekend: 'Agreed days off', field_agreed_weeks: 'Members with agreed days off', ent_day_off: 'day off', ent_worked_day: 'extra working day',
  err_already_working: 'The project already works on these days', err_day_exists: 'An exception is already recorded in this period', err_agreed_not_worker: 'Days off are agreed with managers and members only, because only they have tasks',
};
