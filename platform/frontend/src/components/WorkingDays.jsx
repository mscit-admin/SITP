import { useId, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { Check, Confirm, Dialog, Form, Input, Loaded, Select, useLoad, useToast } from './ui.jsx';

// The names of weekly days off: "Sat, Sun"
export function useWeek() {
  const { t, lang, weekday } = useI18n();
  return days => (days.length ? days.map(n => (lang === 'ar' ? weekday(n) : weekday(n).slice(0, 3))).join(lang === 'ar' ? '، ' : ', ') : t('wd_every'));
}
export const sameWeek = (a, b) => String(a.toSorted()) === String(b.toSorted());

// Either the days of the layer above (value null) or a week of one's own, which starts as a copy of them
function Week({ above, aboveText, ownText, value, onChange, disabled }) {
  const { t, weekday } = useI18n(), group = useId();
  const pick = (own, label, v) => <label className="check"><input type="radio" name={group} checked={own === !!value} onChange={() => onChange(v)} />{label}</label>;
  return (
    <fieldset className="plain" disabled={disabled}><legend>{t('wd_source')}</legend>
      <div className="pick tall">{pick(false, aboveText, null)}{pick(true, ownText, above)}</div>
      {value && <div className="wd-week">{[0, 1, 2, 3, 4, 5, 6].map(n => (
        <Check key={n} label={weekday(n)} value={value.includes(n)} disabled={value.length === 6 && !value.includes(n)} onChange={on => onChange(on ? [...value, n].sort() : value.filter(x => x !== n))} />))}</div>}
    </fieldset>
  );
}

// In the settings of the project
export default function WorkingDays({ p }) {
  const { t, nm, day, weekday } = useI18n(), { attempt } = useToast(), names = useWeek(), url = p.url + '/working-days';
  const state = useLoad(() => api.get(url), [url]);
  const [adding, setAdding] = useState(false), [ask, setAsk] = useState(null), [draft, setDraft] = useState(null);
  const run = async fn => { await attempt(fn); setAsk(null); await state.reload(); };
  // What is chosen shows at once; the changes go out one after the other, each with the whole week.
  const queue = useRef(Promise.resolve()), latest = useRef(0);
  const choose = weekend => {
    const n = ++latest.current;
    setDraft({ weekend });
    queue.current = queue.current.then(async () => {
      await attempt(() => api.put(url, { weekend }));
      if (n === latest.current) await state.reload();
      if (n === latest.current) setDraft(null);
    });
  };
  const what = d => (!d.works ? nm(d) : d.holiday_ar ? t('wd_works_on', { name: nm(d, 'holiday') }) : t('wd_works'));
  return (
    <section className="card narrow wd">
      <h2>{t('wd_title')}</h2>
      <p className="muted small">{t('wd_layers')} {t('wd_now')}</p>
      <Loaded state={state}>{d => <>
        <Week above={d.organisation} aboveText={t('wd_org', { days: names(d.organisation) })} ownText={t('wd_own')} value={draft ? draft.weekend : d.weekend} disabled={!p.editable} onChange={choose} />
        <div className="row between"><h3>{t('wd_exceptions')}</h3>{p.editable && <button className="btn small" onClick={() => setAdding(true)}>{t('wd_add')}</button>}</div>
        <p className="muted small">{t('wd_exceptions_d')}</p>
        {d.days.length ? <ul className="notes">{d.days.map(x => <li key={x.day} className="row between"><span>{what(x)} <span className="muted small block-line">{weekday(new Date(x.day + 'T00:00:00').getDay())} · {day(x.day)}</span></span>
          {p.editable && <button className="btn small" aria-label={`${t('remove')}: ${day(x.day)}`} onClick={() => setAsk(x)}>{t('remove')}</button>}</li>)}</ul> : <p className="muted">{t('wd_none')}</p>}
      </>}</Loaded>
      {adding && <Exception url={url} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); state.reload(); }} />}
      {ask && <Confirm title={t('wd_remove_ask', { day: day(ask.day) })} note={what(ask)} action={t('remove')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.del(`${url}/days/${ask.day}`))} />}
    </section>
  );
}

function Exception({ url, onClose, onSaved }) {
  const { t } = useI18n();
  const [works, setWorks] = useState(false), [f, set] = useState({ from: '', to: '' }), on = k => v => set({ ...f, [k]: v });
  return (
    <Dialog title={t('wd_add')} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => {
        const { from, to, name_ar, name_en } = f;
        await api.post(url + '/days', { works, from, to: to || from, ...(works ? {} : { name_ar, name_en }) }); onSaved();
      }}>
        <Select label={t('wd_kind')} hint={works ? t('wd_works_d') : undefined} value={works ? 'works' : 'off'} onChange={v => setWorks(v === 'works')} options={[['off', t('wd_off')], ['works', t('wd_works')]]} />
        {!works && <><Input label={t('name_ar')} dir="rtl" required maxLength={100} value={f.name_ar} onChange={on('name_ar')} /><Input label={t('name_en')} dir="ltr" required maxLength={100} value={f.name_en} onChange={on('name_en')} /></>}
        <div className="two-col tight"><Input label={t('from')} type="date" required value={f.from} onChange={on('from')} /><Input label={t('to')} type="date" min={f.from} value={f.to} onChange={on('to')} /></div>
      </Form>
    </Dialog>
  );
}

// The days off agreed with one member. week: those of the project
export function AgreedDays({ p, member, week, onClose, onSaved }) {
  const { t } = useI18n(), names = useWeek(), [weekend, set] = useState(member.weekend);
  return (
    <Dialog title={t('wd_edit_of', { name: member.full_name })} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => { await api.put(`${p.url}/members/${member.user_id}/working-days`, { weekend }); onSaved(); }}>
        <Week above={week} aboveText={t('wd_as_project', { days: names(week) })} ownText={t('wd_agreed')} value={weekend} onChange={set} />
        <p className="muted small">{t('wd_agreed_d')}</p>
      </Form>
    </Dialog>
  );
}
