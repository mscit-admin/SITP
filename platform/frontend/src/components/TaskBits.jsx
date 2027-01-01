import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import '../styles/task-fields.css';

// Small parts of a task, the same on every page that shows one.
export const PRIORITIES = ['urgent', 'high', 'normal', 'low'], TYPES = ['task', 'feature', 'bug', 'improvement'];
export const TEST = ['not_tested', 'passed', 'failed', 'retest'], REVIEW = ['not_reviewed', 'in_review', 'changes_requested', 'approved'], STATES = ['open', 'overdue', 'at_risk', 'on_track', 'no_date', 'done'];
export const COLORS = ['gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'pink'];
export const taskUrl = (projectId, number) => `/projects/${projectId}/task/${number}`;

// draggable: a link is dragged by itself otherwise, instead of the card around it
export const TaskKey = ({ code, number, projectId }) => <Link className="t-key" draggable={false} to={taskUrl(projectId, number)}><bdi dir="ltr">{code}-{number}</bdi></Link>;

const PATHS = {
  urgent: 'M3 8l5-5 5 5M3 13l5-5 5 5', high: 'M3 10l5-5 5 5', normal: 'M3 6h10M3 10h10', low: 'M3 6l5 5 5-5',
  task: 'M3 3h10v10H3zM5.5 8l2 2 3.5-4', feature: 'M8 2.5v11M2.5 8h11', bug: 'M8 5a3 3 0 0 1 3 3v2a3 3 0 0 1-6 0V8a3 3 0 0 1 3-3zM5 8H2M14 8h-3M5.5 11.5L3 13.5M10.5 11.5l2.5 2M6 5L4.5 2.5M10 5l1.5-2.5', improvement: 'M8 13.5V3M4 7l4-4 4 4',
};
const Mark = ({ of }) => <svg className="mark" viewBox="0 0 16 16" aria-hidden="true"><path d={PATHS[of]} /></svg>;
export const Priority = ({ value }) => { const { t } = useI18n(); return <span className={'prio p-' + value} title={t('priority')}><Mark of={value} />{t('priority_' + value)}</span>; };
export const TypeTag = ({ value }) => { const { t } = useI18n(); return <span className={'ttype y-' + value} title={t('type')}><Mark of={value} />{t('type_' + value)}</span>; };
export const Label = ({ item }) => <span className={'label c-' + item.color}><bdi>{item.name}</bdi></span>;
export function Labels({ items }) {
  const { t } = useI18n();
  return items?.length > 0 && <ul className="labels" aria-label={t('labels')}>{items.map(l => <li key={l.id}><Label item={l} /></li>)}</ul>;
}

// ERP-125, erp-125 or 125, also in Arabic digits; the server reads a search the same way (numberIn in services/structure.js)
export function numberIn(q, code) {
  const [, prefix, n] = /^(?:(.+)-)?(\d{1,9})$/.exec(q.trim().replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660)) ?? [];
  return n && (prefix === undefined || prefix.toUpperCase() === code) ? Number(n) : null;
}

export const priorityOptions = t => PRIORITIES.map(v => [v, t('priority_' + v)]);
export const typeOptions = t => TYPES.map(v => [v, t('type_' + v)]);

// The filters that are not always needed, behind a button of the toolbar that counts the active ones. end: what comes after the button.
export function MoreFilters({ active, end, children }) {
  const { t } = useI18n(), id = useId();
  const [open, setOpen] = useState(active > 0);
  return (
    <>
      <button className="btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{active ? t('more_filters_n', { n: active }) : t('more_filters')}</button>
      {end}
      <div id={id} className="more-filters" hidden={!open}>{children}</div>
    </>
  );
}
