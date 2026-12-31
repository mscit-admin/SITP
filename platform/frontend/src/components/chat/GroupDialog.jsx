import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/index.jsx';
import { api, qs } from '../../lib/api.js';
import { useSession } from '../../lib/session.jsx';
import { Confirm, Dialog, Form, Input, Loaded, Select, Tag, useLoad } from '../ui.jsx';
import { useOverview } from './shared.js';
import '../../styles/admin-chat.css';

const iso = s => '\u2068' + s + '\u2069';
const usePost = () => { const { t } = useI18n(); return ['all', 'managers'].map(v => [v, t('post_chat_group_' + v)]); };

// The members of a private channel, and its management for those who may (new ones: NewChannel.jsx). base: '/chat', or
// '/chat-admin' for system administrators. onChanged({ id, left }) after every change; when somebody leaves, onClose comes
// first, so that a page may go elsewhere in onChanged.
export default function GroupDialog(p) { return <Manage key={p.id} {...p} />; }

// People the server allows. Names appear only for what is typed; project: only its people. picked: [{ id, full_name, username }]; single: choosing closes the search.
export function People({ base, project, label, hint, picked, onChange, skip = [], single = false }) {
  const { t } = useI18n(), [typed, setTyped] = useState(''), [q, setQ] = useState(''), box = useRef(null);
  useEffect(() => { const id = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(id); }, [typed]);
  const state = useLoad(() => (q ? api.get(base + '/people' + qs({ group: base === '/chat' && '1', project, q })) : Promise.resolve({ people: [], more: false })), [base, project, q]);
  const pick = p => { onChange([...picked, p]); setTyped(''); setQ(''); box.current?.focus(); };
  return (
    <>
      {picked.length > 0 && <><p className="muted small grp-picked">{t(single ? 'grp_owner' : 'grp_picked')}</p><ul className="chips">{picked.map(p => <li key={p.id}><bdi>{p.full_name}</bdi> <button type="button" className="link" aria-label={t('grp_unpick', { name: p.full_name })} onClick={() => onChange(picked.filter(x => x.id !== p.id))}>×</button></li>)}</ul></>}
      {!(single && picked.length) && <>
        <Input ref={box} type="search" label={label} placeholder={t('chat_type_name')} autoComplete="off" hint={hint} maxLength={60} value={typed} onChange={setTyped} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
        {typed.trim() && q && <Loaded state={state}>{({ people, more }) => {
          const list = people.filter(p => !skip.includes(p.id) && !picked.some(x => x.id === p.id));
          return <>{list.length ? <ul className="pick found">{list.map(p => <li key={p.id}><button type="button" className="link" onClick={() => pick(p)}><bdi>{p.full_name}</bdi> <bdi className="muted small">@{p.username}</bdi>{p.about && <span className="muted small"> · <bdi>{p.about}</bdi></span>}</button></li>)}</ul> : <p className="muted small">{t('grp_none_found')}</p>}
            {more && <p className="muted small">{t('grp_more')}</p>}</>;
        }}</Loaded>}
      </>}
    </>
  );
}

function Manage({ base, id, onClose, onChanged }) {
  const { t, nm, errText } = useI18n(), me = useSession().user.id, post = usePost(), url = `${base}/groups/${id}`, state = useOverview(url);
  const [edit, setEdit] = useState({}), [picked, setPicked] = useState([]), [ask, setAsk] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(null), [done, setDone] = useState(false);
  // messages stand in the dialog: the page behind it, with its own messages, is covered
  const act = async (fn, left = false) => {
    if (busy) return false;
    setBusy(true); setError(null); setDone(false);
    let error = null;
    try { await fn(); } catch (e) { error = e; }
    if (!error && left && base === '/chat') { onClose(); onChanged?.({ id, left }); return true; }
    if (!error) onChanged?.({ id, left });
    setError(error); setDone(!error); setAsk(null);
    await state.reload(); setBusy(false);
    return !error;
  };
  const g = state.data, title = g ? iso(g.name) : t('chat_kind_private');
  return (
    <Dialog title={title} onClose={onClose}>
      <Loaded state={state}>{({ members, manage, member, archived, max }) => {
        const can = manage && !archived && !g.project_archived, now = { name: g.name, post: g.post, ...edit }, owners = members.filter(m => m.is_owner).length;
        const changes = Object.fromEntries(Object.entries(edit).filter(([k, v]) => v !== g[k]));
        // what follows when this person goes
        const after = (m, mine) => (members.length === 1 ? t('grp_last_member' + mine) : m.is_owner && owners === 1 ? t('grp_next_owner' + mine) : '');
        return (
          <div className="grp">
            {(archived || g.project_archived) && <p className="notice">{t(g.project_archived ? 'err_project_archived' : 'grp_archived')}</p>}
            <p className="muted small">{t('chat_kind_private')}{g.project_id && <> · <bdi>{nm(g)}</bdi> <bdi className="code">{g.code}</bdi></>}</p>
            {can ? <form onSubmit={async e => { e.preventDefault(); if (await act(() => api.patch(url, changes))) setEdit({}); }}>
              <div className="two-col tight">
                <Input label={t('grp_name')} required maxLength={80} value={now.name} onChange={v => setEdit({ ...edit, name: v })} />
                <Select label={t('field_post')} value={now.post} onChange={v => setEdit({ ...edit, post: v })} options={post} />
              </div>
              {Object.keys(changes).length > 0 && <div className="row"><button className="btn primary" disabled={busy}>{t('save')}</button><button type="button" className="btn" onClick={() => setEdit({})}>{t('discard')}</button></div>}
            </form> : <p><span className="muted">{t('field_post')}:</span> {t('post_chat_group_' + g.post)}</p>}
            <section><h3>{t('grp_members', { n: members.length, max })}</h3>
              {members.length ? <ul className="grp-members">{members.map(m => (
                <li key={m.id}><span className="grp-who"><bdi>{m.full_name}</bdi>{m.id === me && ` (${t('grp_you')})`} <bdi className="muted small">@{m.username}</bdi> {m.is_owner && <Tag kind="info">{t('grp_owner')}</Tag>} {!m.takes_part && <span title={t('grp_no_access_hint')}><Tag kind="warn">{t('grp_no_access')}</Tag></span>}</span>
                  {can && <span className="row"><button type="button" className="btn small" disabled={busy} aria-label={`${t(m.is_owner ? 'grp_drop_owner' : 'grp_make_owner')}: ${m.full_name}`} onClick={() => act(() => api.patch(`${url}/members/${m.id}`, { is_owner: !m.is_owner }))}>{t(m.is_owner ? 'grp_drop_owner' : 'grp_make_owner')}</button>
                    {m.id !== me && <button type="button" className="btn small" disabled={busy} aria-label={`${t('remove')}: ${m.full_name}`} onClick={() => setAsk({ title: t('grp_remove_ask', { name: iso(m.full_name) }), note: `${t('grp_remove_note')} ${after(m, '')}`, action: t('remove'), run: () => act(() => api.del(`${url}/members/${m.id}`)) })}>{t('remove')}</button>}</span>}
                </li>))}</ul> : <p className="muted">{t('grp_empty')}</p>}</section>
            {can && <section><h3>{t('grp_add')}</h3>
              <People base={base} project={g.project_id} label={t('grp_find')} hint={`${t('grp_past')}${g.project_id ? ' ' + t('grp_find_project') : base === '/chat' ? ' ' + t('grp_find_hint') : ''}`} picked={picked} onChange={setPicked} skip={[me, ...members.map(m => m.id)]} />
              {picked.length > 0 && <button type="button" className="btn primary" disabled={busy} onClick={async () => { if (await act(() => api.post(url + '/members', { user_ids: picked.map(p => p.id) }))) setPicked([]); }}>{t('grp_add_n', { n: picked.length })}</button>}
              {!member && <div className="grp-join"><p className="muted small">{t('grp_join_note')}</p><button type="button" className="btn small" disabled={busy} onClick={() => act(() => api.post(url + '/members', { user_ids: [me] }))}>{t('grp_join')}</button></div>}
            </section>}
            {error && <p className="form-error" role="alert">{errText(error)}</p>}
            <p className="muted small" role="status">{done && !error ? t('saved') : ''}</p>
            <div className="dialog-actions">
              {member && <button type="button" className="btn" disabled={busy} onClick={() => setAsk({ title: t('grp_leave_ask', { name: iso(g.name) }), note: `${t('grp_leave_note')} ${after(members.find(m => m.id === me) ?? {}, '_me')}`, action: t('grp_leave'), run: () => act(() => api.del(`${url}/members/${me}`), true) })}>{t('grp_leave')}</button>}
              {can && <button type="button" className="btn" disabled={busy} onClick={() => setAsk({ title: t('grp_archive_ask', { name: iso(g.name) }), note: t('grp_archive_note'), action: t('archive'), run: () => act(() => api.post(url + '/archive')) })}>{t('grp_archive')}</button>}
              {manage && archived && !g.project_archived && <button type="button" className="btn" disabled={busy} onClick={() => act(() => api.post(url + '/restore'))}>{t('grp_restore')}</button>}
              <button type="button" className="btn push" onClick={onClose}>{t('close')}</button>
            </div>
            {ask && <Confirm title={ask.title} note={ask.note} action={ask.action} onClose={() => setAsk(null)} onConfirm={ask.run} />}
          </div>
        );
      }}</Loaded>
      {!g && <div className="dialog-actions"><button type="button" className="btn" onClick={onClose}>{t('close')}</button></div>}
    </Dialog>
  );
}
