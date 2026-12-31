import { useState } from 'react';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { Dialog, Form, Input, Select } from '../ui.jsx';
import { People } from './GroupDialog.jsx';

// A new channel: public (everyone in a project) or private (chosen members, in a project or apart from all). The kind has
// to be chosen, because it cannot be changed later.
//   projects: [{ id, name, manage }] that are not archived; mayPrivate: private ones in every project and apart from them;
//   project: chosen beforehand, fixed: and not to be changed; base '/chat-admin': another person can be made the owner.
// onDone({ type: 'c' | 'g', id })
export default function NewChannel({ base = '/chat', projects, mayPrivate, project = '', fixed = false, onClose, onDone }) {
  const { t } = useI18n(), admin = base === '/chat-admin';
  const [f, set] = useState({ name: '', kind: '', project: String(project), post: 'all' }), [members, setMembers] = useState([]), [who, setWho] = useState('me'), [owner, setOwner] = useState([]);
  const on = k => v => set({ ...f, [k]: v }), open = f.kind === 'public', closed = f.kind === 'private', other = admin && who === 'other';
  const choices = projects.filter(p => p.manage || (mayPrivate && !open)), here = projects.find(p => String(p.id) === f.project);
  const may = { public: fixed ? here?.manage : projects.some(p => p.manage), private: fixed ? here?.manage || mayPrivate : mayPrivate || projects.some(p => p.manage) };
  const kind = v => { set({ ...f, kind: v, project: fixed || v === 'private' || here?.manage ? f.project : '' }); };
  // other people belong to another project
  const move = v => { set({ ...f, project: v }); setMembers([]); setOwner([]); };
  const submit = async () => {
    if (open) return onDone({ type: 'c', id: (await api.post(`/projects/${f.project}/channels`, { name: f.name, post: f.post })).id });
    if (other && !owner.length) throw { code: 'grp_owner' };
    const g = await api.post(base + '/groups', { name: f.name, post: f.post, project_id: Number(f.project) || null, members: members.map(m => m.id), ...(other ? { owner: owner[0].id } : {}) });
    onDone({ type: 'g', id: g.id });
  };
  return (
    <Dialog title={t('chat_new_channel')} onClose={onClose}>
      <Form submit={t('chat_create')} onCancel={onClose} onSubmit={submit}>
        <Input label={t('chat_channel_name')} required autoFocus maxLength={80} value={f.name} onChange={on('name')} />
        <fieldset className="kinds"><legend>{t('chat_kind')}</legend>
          {['public', 'private'].map(k => (
            <label key={k} className={'kind' + (f.kind === k ? ' on' : '') + (may[k] ? '' : ' dim')}><input type="radio" name="kind" required disabled={!may[k]} checked={f.kind === k} onChange={() => kind(k)} />
              <span><strong>{t('chat_kind_' + k)}</strong><small className="muted">{t(may[k] ? `chat_kind_${k}_d` : 'chat_kind_no')}</small></span></label>))}
        </fieldset>
        {f.kind && !fixed && <Select label={t('project')} required={open} value={f.project} onChange={move} hint={closed ? t('chat_project_hint') : undefined}
          options={[...(open ? [['', t('choose_project')]] : mayPrivate ? [['', t('chat_no_project')]] : f.project ? [] : [['', t('choose_project')]]), ...choices.map(p => [p.id, p.name])]} />}
        {f.kind && <Select label={t('field_post')} value={f.post} onChange={on('post')} options={['all', 'managers'].map(v => [v, t(`post_${open ? 'channel' : 'chat_group'}_${v}`)])} />}
        {closed && <>
          {admin && <Select label={t('grp_owner_pick')} value={who} onChange={setWho} options={[['me', t('grp_owner_me')], ['other', t('grp_owner_other')]]} hint={other ? t('grp_owner_note') : undefined} />}
          {other && <People base={base} project={f.project} label={t('grp_owner_find')} single picked={owner} onChange={v => { setOwner(v); setMembers(members.filter(m => !v.some(o => o.id === m.id))); }} />}
          <People base={base} project={f.project} label={t('grp_add')} hint={f.project ? t('grp_find_project') : admin ? undefined : t('grp_find_hint')} picked={members} onChange={setMembers} skip={other ? owner.map(o => o.id) : []} />
        </>}
      </Form>
    </Dialog>
  );
}
