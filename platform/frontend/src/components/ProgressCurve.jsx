import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';

const num = d => Date.parse(d + 'T00:00:00Z') / 86_400_000;
const iso = n => new Date(n * 86_400_000).toISOString().slice(0, 10);
const H = 260, TOP = 12, BOTTOM = 28, SIDE = 44;

// Planned against actual progress (S-curve). Time runs left to right in both languages, like the dates in a Gantt chart.
export default function ProgressCurve({ d }) {
  const { t, day, shortDay, lang } = useI18n();
  const box = useRef(null), [w, setW] = useState(0), [at, setAt] = useState(null);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width))); o.observe(box.current); return () => o.disconnect(); }, []);

  const from = Math.min(num(d.curve[0].day), num(d.actual[0]?.day ?? d.today)), planEnd = num(d.curve.at(-1).day);
  // a forecast far beyond the plan would squeeze the curve; its date is in the figures above
  const last = d.actual.at(-1), fc = d.forecast && d.pct < 100 && num(d.forecast) <= planEnd + (planEnd - from) / 2 ? num(d.forecast) : null;
  const to = Math.max(planEnd, fc ?? 0, from + 1);
  const x = n => SIDE + ((n - from) / (to - from)) * (w - SIDE - 16), y = v => TOP + (1 - v / 100) * (H - TOP - BOTTOM);
  const path = pts => pts.map((p, i) => `${i ? 'L' : 'M'}${x(num(p.day)).toFixed(1)},${y(p.pct).toFixed(1)}`).join('');
  const days = [...new Set([...d.curve, ...d.actual].map(p => p.day))].sort();
  // both readings of a day: the plan between two points, the last recorded actual
  const plan = n => { const i = d.curve.findIndex(p => num(p.day) >= n); if (i < 1) return d.curve[Math.max(i, 0)].pct; const a = d.curve[i - 1], b = d.curve[i]; return a.pct + ((b.pct - a.pct) * (n - num(a.day))) / (num(b.day) - num(a.day)); };
  const act = n => (n > num(d.today) ? null : d.actual.findLast(p => num(p.day) <= n)?.pct ?? null);
  const pct = v => (v === null ? '—' : `${Math.round(v * 10) / 10}%`);
  const steps = Math.max(1, Math.min(5, Math.floor(w / 110) - 1));
  const ticks = [...new Set(Array.from({ length: steps + 1 }, (_, i) => Math.round(from + ((to - from) * i) / steps)))];
  const pick = px => { const n = from + ((px - SIDE) / (w - SIDE - 16)) * (to - from); setAt(days.reduce((a, b) => (Math.abs(num(b) - n) < Math.abs(num(a) - n) ? b : a))); };
  const key = e => { const i = days.indexOf(at ?? d.today), step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (step) { e.preventDefault(); setAt(days[Math.min(days.length - 1, Math.max(0, i + step))]); } };

  return (
    <figure className="curve">
      <ul className="legend"><li><i className="k plan" />{t('planned')}</li><li><i className="k actual" />{t('actual')}</li>{fc && <li><i className="k forecast" />{t('forecast')}</li>}</ul>
      <div ref={box} className="plot" dir="ltr">
        {w > 0 && <svg width={w} height={H} role="img" aria-label={`${t('curve_title')}. ${t('planned')}: ${pct(d.planned_now)}. ${t('actual')}: ${pct(d.pct)}`} tabIndex={0}
          onPointerMove={e => pick(e.clientX - box.current.getBoundingClientRect().left)} onPointerLeave={() => setAt(null)} onKeyDown={key} onFocus={() => setAt(a => a ?? d.today)} onBlur={() => setAt(null)}>
          {[0, 25, 50, 75, 100].map(v => <g key={v}><line className="grid" x1={SIDE} x2={w - 16} y1={y(v)} y2={y(v)} /><text x={SIDE - 8} y={y(v) + 4} textAnchor="end">{v}%</text></g>)}
          {ticks.map((n, i) => <text key={n} x={x(n)} y={H - 8} textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}>{'\u2068' + shortDay(iso(n), to - from > 300) + '\u2069'}</text>)}
          <line className="now" x1={x(num(d.today))} x2={x(num(d.today))} y1={TOP} y2={H - BOTTOM} />
          <path className="line plan" d={path(d.curve)} />
          {fc && last && <path className="line forecast" d={path([last, { day: iso(fc), pct: 100 }])} />}
          <path className="line actual" d={path(d.actual)} />
          {last && <circle className="dot" cx={x(num(last.day))} cy={y(last.pct)} r={5} />}
          {at && <line className="cross" x1={x(num(at))} x2={x(num(at))} y1={TOP} y2={H - BOTTOM} />}
        </svg>}
        {at && <div className="tip" dir={lang === 'ar' ? 'rtl' : 'ltr'} style={{ left: Math.min(Math.max(x(num(at)), 80), w - 80) }}><b>{day(at)}</b>
          <span><i className="k plan" /><b className="num">{pct(plan(num(at)))}</b> {t('planned')}</span><span><i className="k actual" /><b className="num">{pct(act(num(at)))}</b> {t('actual')}</span></div>}
      </div>
      <details><summary>{t('show_table')}</summary><div className="table-wrap scroll"><table>
        <thead><tr><th>{t('date')}</th><th>{t('planned')}</th><th>{t('actual')}</th></tr></thead>
        <tbody>{days.map(k => <tr key={k}><td>{day(k)}</td><td className="num">{pct(plan(num(k)))}</td><td className="num">{pct(act(num(k)))}</td></tr>)}</tbody></table></div></details>
    </figure>
  );
}
