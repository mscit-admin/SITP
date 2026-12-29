import { useState } from 'react';
import { Confirm, Loaded, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import '../../styles/admin-users.css';

export default function Permissions() {
  const { t } = useI18n(), { attempt } = useToast();
  const state = useLoad(() => api.get('/permissions'), []);
  const [edits, setEdits] = useState({}), [ask, setAsk] = useState(false), [busy, setBusy] = useState(false);
  const save = async fn => { setBusy(true); if (await attempt(fn)) { setEdits({}); await state.reload(); } setBusy(false); };
  return (
    <>
      <div className="head"><h1>{t('adm_permissions')}</h1></div>
      <p>{t('permissions_intro')} {t('permissions_admin')}</p>
      <Loaded state={state}>{({ roles, permissions }) => {
        const by = Object.fromEntries(permissions.map(p => [p.key, p])), id = (role, key) => `${role}:${key}`;
        const value = (role, key, e = edits) => e[id(role, key)] ?? by[key].cells[role].value;
        const differs = (role, p) => value(role, p.key) !== p.cells[role].default;
        // giving one gives what it needs; taking one away takes what needs it
        const toggle = (role, key, on) => {
          const next = { ...edits };
          const set = k => {
            const c = by[k].cells[role];
            if (c.fixed) return;
            if (c.value === on) delete next[id(role, k)]; else next[id(role, k)] = on;
            if (on) { if (by[k].needs) set(by[k].needs); } else permissions.filter(p => p.needs === k).forEach(p => set(p.key));
          };
          set(key);
          setEdits(next);
        };
        const n = Object.keys(edits).length, off = permissions.reduce((a, p) => a + roles.filter(r => differs(r, p)).length, 0);
        return (
          <>
            <div className="table-wrap"><table className="perms">
              <thead><tr><th scope="col">{t('permission')}</th>{roles.map(r => <th key={r} scope="col">{t('role_' + r)}</th>)}</tr></thead>
              <tbody>{permissions.map(p => (
                <tr key={p.key}><th scope="row">{t('perm_' + p.key)}{t('permd_' + p.key) !== 'permd_' + p.key && <div className="muted small">{t('permd_' + p.key)}</div>}</th>
                  {roles.map(r => {
                    const c = p.cells[r];
                    if (c.fixed) return <td key={r} className="muted small">{t(c.value ? 'perm_always' : 'perm_never')}</td>;
                    const changed = differs(r, p), hint = t(c.default ? 'perm_default_on' : 'perm_default_off');
                    return <td key={r} className={changed ? 'differs' : ''} title={hint}><label><input type="checkbox" disabled={busy} checked={value(r, p.key)} onChange={e => toggle(r, p.key, e.target.checked)}
                      aria-label={`${t('role_' + r)}: ${t('perm_' + p.key)}${changed ? ` (${t('perm_changed')})` : ''}`} /></label></td>;
                  })}</tr>
              ))}</tbody>
            </table></div>
            <p className="muted small perm-note">{off ? <><i className="differs-key" />{t('perm_differs_n', { n: off })}</> : t('perm_all_default')}<br />{t('perm_linked')}</p>
            <div className="perm-save">
              <button className="btn primary" disabled={!n || busy} onClick={() => save(() => api.patch('/permissions', edits))}>{t('save')}</button>
              {n > 0 && <><button className="btn" disabled={busy} onClick={() => setEdits({})}>{t('discard')}</button><Tag kind="warn">{t('perm_unsaved', { n })}</Tag></>}
              <button className="btn push" disabled={busy || !permissions.some(p => roles.some(r => p.cells[r].value !== p.cells[r].default))} onClick={() => setAsk(true)}>{t('restore_defaults')}</button>
            </div>
          </>
        );
      }}</Loaded>
      {ask && <Confirm title={t('restore_defaults_ask')} note={t('restore_defaults_note')} action={t('restore_defaults')} onClose={() => setAsk(false)}
        onConfirm={async () => { await save(() => api.post('/permissions/restore-defaults')); setAsk(false); }} />}
    </>
  );
}
