import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import ItemForm, { itemUrl } from './ItemForm.jsx';
import { useLoad, useToast } from './ui.jsx';

const TITLE = 300;                                       // the server's limit
const MARK = { ar: ' (نسخة)', en: ' (copy)' };           // in the language of the title, not of the screen

// The form of a new task, filled with this one: nothing of its progress, and nothing is stored before it is saved.
// onSaved(the new task)
export default function CopyTask({ p, task, onClose, onSaved }) {
  const { t, nm, errText } = useI18n(), { show } = useToast(), key = n => `${p.project.code}-${n}`;
  const state = useLoad(async () => {
    try {
      const [m, c] = await Promise.all([api.get(p.url + '/members'), api.get(itemUrl(p, 'task', task.id) + '/checklist')]);
      return { members: m.members, checklist: c.items.map(x => x.text) };
    } catch (e) { show(errText(e), true); onClose(); throw e; }
  }, []);
  if (!state.data) return null;
  const people = state.data.members.filter(m => m.is_active && ['manager', 'member'].includes(m.role)).map(m => [m.user_id, m.full_name]);
  const parents = p.groups.filter(g => !g.archived_at).flatMap(g => g.components.filter(c => !c.archived_at).map(c => [c.id, `${nm(g)} › ${nm(c)}`]));
  const { id, actual_start, actual_done, ...rest } = task, title = l => task['title_' + l].slice(0, TITLE - MARK[l].length) + MARK[l];
  const item = { ...rest, title_ar: title('ar'), title_en: title('en'), checklist: state.data.checklist, formTitle: t('ct_title', { key: key(task.number) }),
    // whoever cannot be given a new task any more, and a component that was archived
    assignee_id: people.some(([i]) => i === task.assignee_id) ? task.assignee_id : null, component_id: parents.some(([i]) => i === task.component_id) ? task.component_id : parents[0]?.[0] };
  return <ItemForm p={p} level="task" item={item} parents={parents} people={people} onClose={onClose} onSaved={x => { show(t('ct_done', { key: key(x.number) })); return onSaved(x); }} />;
}
