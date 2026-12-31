import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Confirm, Input, Loaded, Select, Tag, useLoad, useToast } from '../../../components/ui.jsx';
import { useI18n } from '../../../i18n/index.jsx';
import { api } from '../../../lib/api.js';
import '../../../styles/admin-users.css';

const ROLES = ['manager', 'member', 'observer'], PERMS = ['chat.use', 'chat.post', 'channels.manage'], MINUTES = [0, 5, 15, 60, 1440];

// edits: { settings, cells }: only what differs from the server
export default function Rules({ settings, reload, edits, setEdits }) {
  const { t } = useI18n(), { attempt, show } = useToast(), perms = useLoad(() => api.get('/permissions'), []);
  const [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [custom, setCustom] = useState(false);
  const now = { ...settings, ...edits.settings }, n = Object.keys(edits.settings).length + Object.keys(edits.cells).length;
  const set = (k, v) => setEdits(e => { const s = { ...e.settings, [k]: v }; if (settings[k] === v) delete s[k]; return { ...e, settings: s }; });
  const other = custom || !MINUTES.includes(now.change_minutes);
  const save = async () => {
    setBusy(true);
    const part = async (key, url) => {
      if (!Object.keys(edits[key]).length) return true;
      if (!(await attempt(() => api.patch(url, edits[key]), null))) return false;
      await (key === 'settings' ? reload() : perms.reload());
      setEdits(e => ({ ...e, [key]: {} }));
      return true;
    };
    if (await part('settings', '/chat-admin/settings') && await part('cells', '/permissions')) { setCustom(false); show(t('saved')); }
    setAsk(false); setBusy(false);
  };
  return (
    <form onSubmit={e => { e.preventDefault(); if (edits.settings.enabled === false) setAsk(true); else save(); }}>
      <div className="cadm-rules">
        <section className="card"><h2>{t('cadm_for_all')}</h2>
          <div className="field"><Check label={t('cadm_enabled')} value={now.enabled} onChange={v => set('enabled', v)} /><small className="muted">{t('cadm_enabled_hint')}</small></div>
          <div className="field"><Check label={t('cadm_direct')} value={now.direct} onChange={v => set('direct', v)} /><small className="muted">{t('cadm_direct_hint')}</small></div>
          <Select label={t('field_groups_by')} hint={t('cadm_groups_hint')} value={now.groups_by} onChange={v => set('groups_by', v)} options={['admins', 'managers', 'everyone'].map(v => [v, t('groups_by_' + v)])} />
          <Select label={t('cadm_minutes')} hint={t('cadm_minutes_hint')} value={other ? 'custom' : now.change_minutes} onChange={v => { setCustom(v === 'custom'); if (v !== 'custom') set('change_minutes', Number(v)); else if (!now.change_minutes) set('change_minutes', 30); }}
            options={[...MINUTES.map(m => [m, t('minutes_' + m)]), ['custom', t('minutes_custom')]]} />
          {other && <Input type="number" dir="ltr" label={t('cadm_minutes_n')} hint={t('cadm_minutes_n_hint')} required min={1} max={10080} step={1} value={now.change_minutes} onChange={v => { setCustom(true); set('change_minutes', v === '' ? '' : Number(v)); }} />}
        </section>
        <section className="card"><h2>{t('cadm_roles')}</h2>
          <Loaded state={perms}>{data => <Matrix permissions={data.permissions} cells={edits.cells} busy={busy} onChange={cells => setEdits(e => ({ ...e, cells }))} />}</Loaded>
          <p className="muted small perm-note">{t('cadm_roles_note')}</p><p className="muted small">{t('cadm_clients')}</p>
          <Link to="/admin/permissions">{t('cadm_all_perms')}</Link>
        </section>
      </div>
      <div className="perm-save">
        <button className="btn primary" disabled={!n || busy}>{t('save')}</button>
        {n > 0 && <><button type="button" className="btn" disabled={busy} onClick={() => { setEdits({ settings: {}, cells: {} }); setCustom(false); }}>{t('discard')}</button><Tag kind="warn">{t('perm_unsaved', { n })}</Tag></>}
      </div>
      {ask && <Confirm title={t('cadm_off_ask')} note={t('cadm_off_note')} action={t('cadm_off_action')} onClose={() => setAsk(false)} onConfirm={save} />}
    </form>
  );
}

// The part of the permissions page about conversations: giving one gives what it needs, taking one away takes what needs it.
function Matrix({ permissions, cells, busy, onChange }) {
  const { t } = useI18n(), by = Object.fromEntries(permissions.map(p => [p.key, p])), id = (role, key) => `${role}:${key}`;
  const toggle = (role, key, on) => {
    const next = { ...cells };
    const set = k => {
      const c = by[k].cells[role];
      if (c.fixed) return;
      if (c.value === on) delete next[id(role, k)]; else next[id(role, k)] = on;
      if (on) { if (by[k].needs) set(by[k].needs); } else permissions.filter(p => p.needs === k).forEach(p => set(p.key));
    };
    set(key);
    onChange(next);
  };
  return (
    <table className="perms cadm-matrix">
      <thead><tr><th scope="col">{t('permission')}</th>{ROLES.map(r => <th key={r} scope="col">{t('role_' + r)}</th>)}</tr></thead>
      <tbody>{PERMS.map(key => (
        <tr key={key}><th scope="row">{t('perm_' + key)}</th>{ROLES.map(r => {
          const c = by[key].cells[r];
          return c.fixed ? <td key={r} className="muted small">{t(c.value ? 'perm_always' : 'perm_never')}</td>
            : <td key={r}><label><input type="checkbox" disabled={busy} checked={cells[id(r, key)] ?? c.value} onChange={e => toggle(r, key, e.target.checked)} aria-label={`${t('role_' + r)}: ${t('perm_' + key)}`} /></label></td>;
        })}</tr>))}</tbody>
    </table>
  );
}
