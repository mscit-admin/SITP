import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';
import { useLoad } from './ui.jsx';

// Who of the project is on leave, now or later (without why), while the platform follows leave. → { of(userId), during(userId, from, to) }
export function useAway(p) {
  const on = !!useSession().user.attendance && p.can('task.view'), list = useLoad(async () => (on ? (await api.get(p.url + '/absences')).absences : []), [p.url, on]).data ?? [];
  const of = id => list.filter(a => a.user_id === Number(id));
  return { of, during: (id, from, to) => { const a = from || to; return a ? of(id).filter(x => x.first_day <= (to || a) && x.last_day >= (from || a)) : []; } };
}
// Only a warning: dates and lateness stay as they are. text: aw_task, or aw_form with a name.
export function AwayNote({ items, name }) {
  const { t, day } = useI18n();
  return items.map(a => <p key={a.first_day} className="notice small at-away" role="note">{t(name ? 'aw_form' : 'aw_task', { name, from: day(a.first_day), to: day(a.last_day) })}</p>);
}
