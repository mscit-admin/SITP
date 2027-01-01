export const ar = {
  gd_followers: 'تحريك المهام التابعة أيضًا', gd_followers_hint: 'إذا تأخرت نهاية المهمة تتأخر المهام التي تعتمد عليها بقدر ما يلزم فقط، ولا تُقدَّم أبدًا.',
  gd_mouse: 'اسحب شريط المهمة لتحريكها، أو طرفه لتغيير تاريخ واحد. على شاشة اللمس اضغط مطولًا ثم اسحب.', gd_keys: 'بلوحة المفاتيح: {move} للتحريك يوم عمل، و{end} لتغيير الاستحقاق، و{save} للحفظ، و{cancel} للإلغاء، و{undo} للتراجع.',
  gd_pushed: 'مهام تابعة تتحرك معها: {n}', gd_done: 'المهام التي تغيرت مواعيدها: {n}', gd_undo: 'تراجع', gd_undone: 'أُعيدت المواعيد السابقة.', gd_stone_done: 'تغيّر موعد المعلم.',
  gd_asked: 'أُرسل تغيير المواعيد للموافقة (عدد المهام: {n}). يبقى المخطط كما هو حتى ذلك الحين.', gd_cancelled: 'أُلغي التغيير.',
  err_plan_changed: 'تغيرت الخطة منذ أن فتحت المخطط، فلم يتغير شيء. عُرضت أحدث نسخة، فأعد المحاولة.', err_shift_finished: 'المهمة منجزة، فلا تتحرك مواعيدها من المخطط.',
  err_shift_too_many: 'لا يمكن تحريك أكثر من {max} مهمة دفعة واحدة', err_shift_too_far: 'تتجاوز المواعيد الجديدة سنة 2099', err_undo_changed: 'تغيرت إحدى المهام بعد ذلك، فلم يُتراجع عن شيء.',
};
export const en = {
  gd_followers: 'Move dependent tasks too', gd_followers_hint: 'When the task ends later, the tasks that depend on it move later too, only as far as needed. They are never moved earlier.',
  gd_mouse: 'Drag the bar of a task to move it, or an edge to change one date. On a touch screen, press and hold first.', gd_keys: 'With the keyboard: {move} moves by a working day, {end} changes the due date, {save} saves, {cancel} cancels, {undo} undoes.',
  gd_pushed: 'Dependent tasks that move too: {n}', gd_done: 'Tasks with new dates: {n}', gd_undo: 'Undo', gd_undone: 'The previous dates are back.', gd_stone_done: 'The milestone has a new date.',
  gd_asked: 'The new dates were sent for approval (tasks: {n}). The chart stays as it is until then.', gd_cancelled: 'Change cancelled.',
  err_plan_changed: 'The plan changed since you opened the chart, so nothing was moved. The latest version is shown; try again.', err_shift_finished: 'The task is finished, so its dates cannot be moved on the chart.',
  err_shift_too_many: 'No more than {max} tasks can be moved at once', err_shift_too_far: 'The new dates go beyond the year 2099', err_undo_changed: 'One of the tasks was changed afterwards, so nothing was undone.',
};
