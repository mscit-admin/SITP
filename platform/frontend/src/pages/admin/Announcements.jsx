import { useState } from 'react';
import { announcementsChanged } from '../../components/AnnouncementBar.jsx';
import { Area, Check, Confirm, Dialog, Form, Input, Loaded, Select, Tag, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import '../../styles/admin-system.css';

const STATE = { showing: 'good', scheduled: 'info', ended: '' };

export default function Announcements() {
  const { t, lang } = useI18n(), { attempt } = useToast();
  const state = useLoad(() => api.get('/announcements/all'), []);
  const [form, setForm] = useState(null), [ask, setAsk] = useState(null);
  // the server sends the wall clock of the organisation; read as UTC and shown as UTC it stays the same in every browser
  const wall = s => <bdi>{new Date(s + 'Z').toLocaleString(lang === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })}</bdi>;
  const changed = () => { setForm(null); setAsk(null); state.reload(); announcementsChanged(); };
  const act = async () => {
    const { id } = ask.item;
    await attempt(() => (ask.kind === 'end' ? api.post(`/announcements/${id}/end`) : api.del(`/announcements/${id}`)));
    changed();
  };
  return (
    <>
      <div className="head"><h1>{t('adm_announcements')}</h1><button className="btn primary" onClick={() => setForm({})}>{t('ann_new')}</button></div>
      <Loaded state={state}>{({ announcements, time_zone }) => <>
        <Zone zone={time_zone} />
        {!announcements.length ? <p className="empty muted">{t('ann_none')}</p> : <div className="table-wrap"><table>
          <thead><tr><th>{t('ann_message')}</th><th>{t('status')}</th><th>{t('ann_from')}</th><th>{t('ann_to')}</th><th>{t('ann_by')}</th><th>{t('actions')}</th></tr></thead>
          <tbody>{announcements.map(a => (
            <tr key={a.id} className={a.state === 'ended' ? 'dim' : ''}>
              <td className="ann-text">{a.kind === 'warning' && <Tag kind="warn">{t('ann_warning')}</Tag>}<p className="pre" lang="ar" dir="auto">{a.text_ar}</p>{a.text_en && <p className="pre muted" lang="en" dir="auto">{a.text_en}</p>}</td>
              <td><Tag kind={STATE[a.state]}>{t('ann_' + a.state)}</Tag></td>
              <td className="nowrap">{wall(a.starts_at)}</td><td className="nowrap">{a.ends_at ? wall(a.ends_at) : t('ann_no_end')}</td><td>{a.created_by ? <bdi>{a.created_by}</bdi> : '—'}</td>
              <td><span className="row"><button className="btn small" onClick={() => setForm(a)}>{t('edit')}</button>
                {a.state !== 'ended' && <button className="btn small" onClick={() => setAsk({ item: a, kind: 'end' })}>{t('ann_end')}</button>}
                <button className="btn small" onClick={() => setAsk({ item: a, kind: 'delete' })}>{t('ann_delete')}</button></span></td>
            </tr>
          ))}</tbody>
        </table></div>}
      </>}</Loaded>
      {form && <AnnouncementForm item={form} zone={state.data?.time_zone} onClose={() => setForm(null)} onSaved={changed} />}
      {ask && <Confirm title={`${t('ann_' + ask.kind)}: ${ask.item.text_ar.slice(0, 60)}`} note={t(`ann_${ask.kind}_ask`)} action={t('ann_' + ask.kind)} onClose={() => setAsk(null)} onConfirm={act} />}
    </>
  );
}

function Zone({ zone }) {
  const { t } = useI18n(), [before, after] = t('ann_zone').split('{zone}');
  return <p className="muted small">{before}<bdi>{zone ?? '—'}</bdi>{after}</p>;
}

function AnnouncementForm({ item, zone, onClose, onSaved }) {
  const { t } = useI18n(), { show } = useToast();
  const [f, set] = useState({ text_ar: item.text_ar ?? '', text_en: item.text_en ?? '', kind: item.kind ?? 'info', starts_at: item.starts_at ?? '', ends_at: item.ends_at ?? '', ...(item.id && { is_active: item.is_active }) });
  const on = k => v => set({ ...f, [k]: v });
  const save = async () => {
    await (item.id ? api.patch(`/announcements/${item.id}`, f) : api.post('/announcements', f));
    show(t('saved')); onSaved();
  };
  return (
    <Dialog title={t(item.id ? 'ann_edit' : 'ann_new')} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={save}>
        <Area label={t('ann_text_ar')} dir="rtl" lang="ar" required maxLength={500} value={f.text_ar} onChange={on('text_ar')} />
        <Area label={`${t('ann_text_en')} (${t('optional')})`} dir="ltr" lang="en" maxLength={500} value={f.text_en} onChange={on('text_en')} />
        <p className="muted small">{t('ann_text_en_hint')}</p>
        <Select label={t('ann_kind')} value={f.kind} onChange={on('kind')} options={[['info', t('ann_info')], ['warning', t('ann_warning')]]} />
        <Zone zone={zone} />
        <div className="two-col tight">
          <Input label={`${t('ann_from')} (${t('optional')})`} hint={t('ann_from_hint')} type="datetime-local" value={f.starts_at} onChange={on('starts_at')} />
          <Input label={`${t('ann_to')} (${t('optional')})`} hint={t('ann_to_hint')} type="datetime-local" value={f.ends_at} onChange={on('ends_at')} />
        </div>
        {item.id && <Check label={t('ann_active')} value={f.is_active} onChange={on('is_active')} />}
      </Form>
    </Dialog>
  );
}
