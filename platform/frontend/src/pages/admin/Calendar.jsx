import { useState } from 'react';
import { Check, Confirm, Dialog, Form, Input, Loaded, useLoad, useToast } from '../../components/ui.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';

export default function CalendarPage() {
  const { t, nm, day, weekday } = useI18n(), { attempt } = useToast();
  const state = useLoad(() => api.get('/calendar'), []);
  const [adding, setAdding] = useState(false), [ask, setAsk] = useState(null);
  const run = async fn => { await attempt(fn); setAsk(null); await state.reload(); };
  return (
    <>
      <div className="head"><h1>{t('work_calendar')}</h1></div>
      <p className="muted">{t('calendar_note')}</p>
      <Loaded state={state}>{({ weekend, holidays, own_days: own }) => (<>
        {own > 0 && <p className="muted">{t('wd_admin', { n: own })}</p>}
        <div className="two-col">
          <section className="card"><h2>{t('weekend')}</h2><div className="pick tall">{[0, 1, 2, 3, 4, 5, 6].map(n => (
            <Check key={n} label={weekday(n)} value={weekend.includes(n)} onChange={on => run(() => api.put('/calendar/weekend', { weekend: on ? [...weekend, n] : weekend.filter(x => x !== n) }))} />))}</div></section>
          <section className="card"><div className="row between"><h2>{t('holidays')}</h2><button className="btn small" onClick={() => setAdding(true)}>{t('add_holiday')}</button></div>
            {holidays.length ? <ul className="notes">{holidays.map(h => <li key={h.day} className="row between"><span>{nm(h)} <span className="muted small block-line">{weekday(new Date(h.day + 'T00:00:00').getDay())} · {day(h.day)}</span></span>
              <button className="btn small" onClick={() => setAsk(h)}>{t('remove')}</button></li>)}</ul> : <p className="muted">{t('no_holidays')}</p>}</section>
        </div>
      </>)}</Loaded>
      {adding && <Holiday onClose={() => setAdding(false)} onSaved={() => { setAdding(false); state.reload(); }} />}
      {ask && <Confirm title={t('remove_holiday_ask', { name: nm(ask), day: day(ask.day) })} action={t('remove')} onClose={() => setAsk(null)} onConfirm={() => run(() => api.del('/calendar/holidays/' + ask.day))} />}
    </>
  );
}

function Holiday({ onClose, onSaved }) {
  const { t } = useI18n();
  const [f, set] = useState({ name_ar: '', name_en: '', from: '', to: '' });
  const on = k => v => set({ ...f, [k]: v });
  return (
    <Dialog title={t('add_holiday')} onClose={onClose}>
      <Form onCancel={onClose} onSubmit={async () => { await api.post('/calendar/holidays', { ...f, to: f.to || f.from }); onSaved(); }}>
        <Input label={t('name_ar')} dir="rtl" required value={f.name_ar} onChange={on('name_ar')} />
        <Input label={t('name_en')} dir="ltr" required value={f.name_en} onChange={on('name_en')} />
        <div className="two-col tight"><Input label={t('from')} type="date" required value={f.from} onChange={on('from')} /><Input label={t('to')} type="date" min={f.from} value={f.to} onChange={on('to')} /></div>
      </Form>
    </Dialog>
  );
}
