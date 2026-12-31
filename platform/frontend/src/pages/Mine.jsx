import { Link } from 'react-router-dom';
import { Labels, Priority, TaskKey, taskUrl, TypeTag } from '../components/TaskBits.jsx';
import { Loaded, Pct, Schedule, Tag, useLoad, useToast } from '../components/ui.jsx';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';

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

export function Notifications() {
  const { t, nm, day, time } = useI18n(), { attempt } = useToast();
  const state = useLoad(() => api.get('/me/notifications'), []);
  const read = async id => { await attempt(() => api.post('/me/notifications/read', { up_to: id }), null); window.dispatchEvent(new Event('pmp:read')); await state.reload(); };
  return (
    <Loaded state={state}>{({ rows }) => (
      <>
        <div className="head"><h1>{t('notifications')}</h1>{rows.some(n => !n.read) && <button className="btn" onClick={() => read(rows[0].id)}>{t('mark_read')}</button>}</div>
        {rows.length ? <ul className="card notes flat">{rows.map(n => (
          <li key={n.id}><span className="muted">{t('n_' + n.kind)}:</span> <Link to={n.number ? taskUrl(n.project_id, n.number) : `/projects/${n.project_id}/schedule`}>{nm(n)}</Link> {!n.read && <Tag kind="info">{t('new')}</Tag>}
            {n.number && <Meta x={n} />}<Labels items={n.labels} /><div className="muted small"><bdi>{nm(n, 'project')}</bdi>{n.due && <> · {t('planned_due')}: {day(n.due)}</>} · {time(n.created_at)}</div></li>
        ))}</ul> : <p className="empty muted">{t('no_notifications')}</p>}
      </>
    )}</Loaded>
  );
}
