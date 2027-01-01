import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Labels, Priority, TaskKey, taskUrl, TypeTag } from '../components/TaskBits.jsx';
import { Check, Loaded, Pct, Schedule, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api, qs } from '../lib/api.js';
import { useLive } from '../lib/live.jsx';
import '../styles/watch.css';

const Meta = ({ x }) => <div className="t-meta"><TaskKey code={x.project_code} number={x.number} projectId={x.project_id} /><TypeTag value={x.type} /><Priority value={x.priority} /></div>;

export function MyTasks() {
  const { t, nm, day } = useI18n();
  const state = useLoad(() => api.get('/me/tasks'), []);
  return (
    <>
      <div className="head"><h1>{t('my_tasks')}</h1></div>
      <Loaded state={state}>{({ tasks }) => (tasks.length ? <div className="table-wrap t-fields"><table>
        <thead><tr><th>{t('task')}</th><th>{t('planned_due')}</th><th>{t('percent')}</th></tr></thead>
        <tbody>{tasks.map(x => <tr key={x.id}><td className="t-name"><Meta x={x} /><Link className="t-title" to={taskUrl(x.project_id, x.number)}>{nm(x, 'title')}</Link><Labels items={x.labels} /><div className="muted small">{nm(x, 'project')} › {nm(x, 'component')}</div></td>
          <td className="nowrap">{x.planned_due && <div>{day(x.planned_due)}</div>}<Schedule s={x.schedule} /></td><td><Pct value={x.percent} /></td></tr>)}</tbody>
      </table></div> : <p className="empty muted">{t('no_my_tasks')}</p>)}</Loaded>
    </>
  );
}

// What a notification says: what happened, who did it (the last one of several) and where. Dates only say what they are.
function useNews() {
  const { t, lang, day } = useI18n();
  return n => {
    if (n.kind.startsWith('leave')) return t('nt_' + (n.leave_status === 'cancelled' ? 'leave_cancelled' : n.kind), { who: n.actor, from: day(n.first_day), to: day(n.last_day) });
    const key = `${n.project_code}-${n.number}`, who = n.actor, what = (n.fields ?? []).map(f => t('nf_' + f)).join(lang === 'ar' ? '، ' : ', '), many = n.times > 1;
    if (n.kind === 'chat_mention') return t('nt_chat', { who, channel: n.channel_general ? t('nt_general') : n.channel });
    if (n.kind === 'group_mention') return t('nt_group', { who, group: n.group_name });
    if (n.kind === 'mention') return t('nt_mention', { who, key });
    if (n.kind === 'note') return t(many ? 'nt_notes' : 'nt_note', { n: n.times, who, key });
    if (n.kind === 'change') return !many && ['archived', 'restored'].includes(n.fields[0]) ? t('nt_' + n.fields[0], { who, key }) : t(many ? 'nt_changes' : 'nt_change', { n: n.times, who, key, what });
    if (n.kind === 'project_added') return t(who ? 'nt_project_added' : 'nt_project_added_0', { who, project: n['project_' + lang] || n.project_ar, role: t('role_' + n.my_role) });
    if (n.kind.startsWith('request_')) return t('nt_' + n.kind, { who, key });
    return n.kind === 'assigned' && who ? t('nt_assigned', { who, key }) : t('n_' + n.kind);
  };
}
const target = n => (n.kind.startsWith('leave') ? '/attendance' + (n.kind === 'leave_asked' ? '/team' : '') : n.kind === 'chat_mention' ? `/chat/c/${n.channel_id}?m=${n.message_id}` : n.kind === 'group_mention' ? `/chat/g/${n.group_id}?m=${n.message_id}` : n.kind === 'project_added' ? `/projects/${n.project_id}` : n.kind === 'request_asked' ? `/projects/${n.project_id}/approvals` : n.number ? taskUrl(n.project_id, n.number) : `/projects/${n.project_id}/schedule`);
const LIMIT = 100;                                       // rows of the list (services/notifications.js)

export function Notifications() {
  const { t, nm, day, time } = useI18n(), { attempt } = useToast(), news = useNews();
  const [unread, setUnread] = useState(false), state = useLoad(() => api.get('/me/notifications' + qs({ unread })), [unread]);
  useLive('notifications', state.reload);
  useLive('sync', state.reload);
  const read = async body => { await attempt(() => api.post('/me/notifications/read', body), null); window.dispatchEvent(new Event('pmp:read')); };
  // only what is on the screen, and what is older when the list is full: news may have come since
  const all = async rows => { await read({ ids: rows.filter(n => !n.read).map(n => n.id), up_to: rows.length === LIMIT ? rows.at(-1).id : 0 }); await state.reload(); };
  const open = n => () => { if (!n.read) read({ ids: [n.id] }); };
  return (
    <>
      <div className="head"><h1>{t('notifications')}</h1><Check label={t('nt_unread_only')} value={unread} onChange={setUnread} />
        {state.data?.rows.some(n => !n.read) && <button className="btn" onClick={() => all(state.data.rows)}>{t('mark_read')}</button>}</div>
      <Loaded state={state}>{({ rows }) => (rows.length ? <ul className="card notes flat nt">{rows.map(n => (
        <li key={n.id}><div><Link className={n.read ? '' : 'nt-new'} to={target(n)} onClick={open(n)} onAuxClick={e => { if (e.button === 1) open(n)(); }}>{news(n)}</Link> {!n.read && <Tag kind="info">{t('new')}</Tag>} {n.archived && <Tag>{t('archived')}</Tag>}</div>
          {nm(n) && <div dir="auto">{nm(n)}</div>}{n.reason && <div className="pre" dir="auto">{t('ap_why', { reason: n.reason })}</div>}{n.number && <Meta x={n} />}<Labels items={n.labels} /><div className="muted small">{n.project_id && <><bdi>{nm(n, 'project')}</bdi> · </>}{n.due && <>{t('planned_due')}: {day(n.due)} · </>}{time(n.created_at)}</div></li>
      ))}</ul> : <p className="empty muted">{t(unread ? 'nt_no_unread' : 'no_notifications')}</p>)}</Loaded>
    </>
  );
}
