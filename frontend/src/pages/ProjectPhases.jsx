// Project phases — data-entry screen (/phases). Here a user with prj_edit enters the completion % of each phase's
// sub-items (and of a legacy simple, item-less phase); the names, weights, sub-items and the auto link are managed on
// the Settings «مراحل المشروع» tab. Reading needs prj_view (the API returns 403 otherwise). The % rolls up to the
// phase and then to the whole project, live, with the same maths as backend services/project-phases.js.
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { pc, pctTone } from '../lib/format.js';
import { Alert, Card, ErrorBox, Loading, Modal, NumberCard, PageHeader, Pct, ProgressBar, toast, useLoad } from '../components/ui.jsx';
import { Icon } from '../components/Icon.jsx';
import { ExportButton } from '../components/ExportButton.jsx';
import { useLiveUpdates } from '../lib/live.js';

const num = v => Math.max(0, Math.min(100, +v || 0));

// effective weight / pct of one phase (mirrors backend phaseEffective). The phase weight is its own stored value; a
// phase with items takes the simple average of their pct (the weight is split equally across them).
function phaseEff(p, systemPct) {
  if (p.auto) return { weight: +p.weight || 0, pct: +systemPct || 0 };
  const items = p.items || [];
  if (items.length) {
    const pct = items.reduce((a, it) => a + (+it.pct || 0), 0) / items.length;
    return { weight: +p.weight || 0, pct };
  }
  return { weight: +p.weight || 0, pct: +p.pct || 0 };
}

export default function ProjectPhases() {
  const { t, nm, fmtDate } = useI18n();
  const { data, error, loading, refresh } = useLoad(o => api.get('/tracker/phases', o), []);
  const [rows, setRows] = useState([]);
  const [systemPct, setSystemPct] = useState(0);
  const [open, setOpen] = useState(() => new Set());
  const [saveErr, setSaveErr] = useState(null);
  const [noteDraft, setNoteDraft] = useState({});   // "phase/item" → the note text being composed (prj_note)
  const [noteBusy, setNoteBusy] = useState('');     // "phase/item" currently being saved, to disable its button
  const [noteModal, setNoteModal] = useState(null); // { pi, ii } of the sub-item whose notes popup is open
  const dirty = useRef(false);
  const timer = useRef(null);
  const nodes = useRef({});                 // phase key → its DOM wrapper, for deep-link scroll
  const location = useLocation();
  // deep link from the dashboard project wheel: /phases#phase-<key> opens that phase and scrolls to it
  const targetKey = location.hash?.startsWith('#phase-') ? decodeURIComponent(location.hash.slice(7)) : null;
  useLiveUpdates(refresh);

  // Seed from the server, but keep the user's unsaved typing in place (dirty flag) so a live refresh never wipes a
  // field mid-edit. The first non-auto phase opens by default.
  useEffect(() => {
    if (!data) return;
    setSystemPct(data.system_pct);
    if (!dirty.current) {
      const ph = data.phases.map(p => ({
        key: p.key, name_ar: p.name_ar, name_en: p.name_en || '', icon: p.icon || 'circle', auto: !!p.auto,
        weight: p.weight, pct: p.pct,
        items: (p.items || []).map(it => ({ key: it.key, name_ar: it.name_ar, name_en: it.name_en || '', pct: it.pct, notes: Array.isArray(it.notes) ? it.notes : [] })),
      }));
      setRows(ph);
      setOpen(s => (s.size ? s : new Set(ph.filter(p => !p.auto).slice(0, 1).map(p => p.key))));
    }
  }, [data]);

  // When arriving via a dashboard-wheel deep link (#phase-<key>), open that phase (collapsing others) and scroll it
  // into view with a brief highlight. Keyed on rows.length so editing a % never re-scrolls.
  useEffect(() => {
    if (!targetKey || !rows.some(r => r.key === targetKey)) return undefined;
    setOpen(new Set([targetKey]));
    const id = requestAnimationFrame(() => {
      const el = nodes.current[targetKey];
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('pp-flash');
      setTimeout(() => el.classList.remove('pp-flash'), 1600);
    });
    return () => cancelAnimationFrame(id);
  }, [targetKey, rows.length]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;        // 403 without prj_view is surfaced here

  const canEdit = !!data.can?.edit;
  const toggle = k => setOpen(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const totalW = rows.reduce((a, p) => a + phaseEff(p, systemPct).weight, 0);
  const overall = totalW > 0 ? rows.reduce((a, p) => { const e = phaseEff(p, systemPct); return a + e.weight * e.pct / totalW; }, 0) : 0;

  // Build the pct-only progress body and save (debounced). Only sub-item % (and a simple phase's own %) are sent.
  const flush = async current => {
    const progress = {};
    current.forEach(r => {
      if (r.auto) return;
      if ((r.items || []).length) progress[r.key] = { items: Object.fromEntries(r.items.map(it => [it.key, num(it.pct)])) };
      else progress[r.key] = { pct: num(r.pct) };
    });
    try { await api.put('/tracker/phases/progress', { progress }); setSaveErr(null); toast(t('saved')); }
    catch (e) { setSaveErr(e); }
  };
  const scheduleSave = next => {
    if (!canEdit) return;
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(next), 700);
  };
  const setItemPct = (pi, ii, v) => {
    setRows(rs => { const next = rs.map((r, i) => (i === pi ? { ...r, items: r.items.map((x, j) => (j === ii ? { ...x, pct: v } : x)) } : r)); scheduleSave(next); return next; });
  };
  const setPhasePct = (pi, v) => {
    setRows(rs => { const next = rs.map((r, i) => (i === pi ? { ...r, pct: v } : r)); scheduleSave(next); return next; });
  };
  // On blur, commit the clamped value and save immediately (no wait).
  const commit = () => { clearTimeout(timer.current); if (canEdit && dirty.current) flush(rows); };

  // Sub-item notes (prj_note) — an append-only history, separate from the % entry so the two permissions work
  // independently. Each note is added as its own entry; the server records the author and the time. Adding a note is
  // an explicit action (not debounced), and the fresh history from the response is merged back into the rows without
  // disturbing any in-progress % edit.
  const canNote = !!data.can?.note;
  const dkey = (pk, ik) => pk + '/' + ik;
  const mergeNotes = payload => {
    const by = Object.fromEntries((payload.phases || []).map(p => [p.key, Object.fromEntries((p.items || []).map(it => [it.key, Array.isArray(it.notes) ? it.notes : []]))]));
    setRows(rs => rs.map(r => ({ ...r, items: (r.items || []).map(it => ({ ...it, notes: by[r.key]?.[it.key] ?? it.notes ?? [] })) })));
  };
  const setDraft = (pk, ik, v) => setNoteDraft(d => ({ ...d, [dkey(pk, ik)]: v }));
  const addNote = async (pk, ik) => {
    const text = (noteDraft[dkey(pk, ik)] || '').trim();
    if (!canNote || !text || noteBusy) return;
    setNoteBusy(dkey(pk, ik));
    try {
      const fresh = await api.post('/tracker/phases/notes', { phase: pk, item: ik, text });
      mergeNotes(fresh);
      setDraft(pk, ik, '');
      setSaveErr(null);
      toast(t('saved'));
    } catch (e) { setSaveErr(e); }
    finally { setNoteBusy(''); }
  };

  return (
    <div>
      <PageHeader title={t('nav_phases')} sub={t('phases_sub')} icon="flag" help="hb_page_phases" helpTitle="nav_phases">
        <ExportButton report="project_phases" />
      </PageHeader>

      {saveErr && <ErrorBox error={saveErr} />}
      <Alert kind="blue">{t('phases_hint')}</Alert>
      {!canEdit && !canNote && <Alert kind="orange">{t('phases_readonly')}</Alert>}

      <div className="grid-cards">
        <NumberCard label={t('pp_overall')} value={pc(overall) + '%'} color={overall >= 90 ? 'green' : overall >= 30 ? 'blue' : 'orange'} />
        <NumberCard label={t('pp_total_weight')} value={pc(totalW)} />
        <NumberCard label={t('pp_phase_count')} value={rows.length} />
      </div>

      <div className="str-tree">
        {rows.map((p, pi) => {
          const e = phaseEff(p, systemPct);
          const tone = pctTone(e.pct);
          const isOpen = open.has(p.key);
          const items = p.items || [];
          const itemEach = items.length ? e.weight / items.length : 0;   // phase weight split equally across items
          return (
            <div key={p.key} id={'phase-' + p.key} ref={el => { nodes.current[p.key] = el; }}>
            <Card className="pp-phase">
              <div className="str-dept-head">
                <button type="button" className="str-toggle" aria-expanded={isOpen} onClick={() => toggle(p.key)}>
                  <Icon name="chevron" size={14} className={'str-chevron' + (isOpen ? ' open' : '')} />
                  <span className="str-emblem" style={{ color: tone.stroke }}><Icon name={p.icon || 'circle'} size={20} /></span>
                  <span className="str-names">
                    <b>{nm(p)}
                      {p.auto && <span className="chip" style={{ background: 'var(--amber-bg)', color: 'var(--amber-text)' }}>{t('pp_auto_chip')}</span>}
                      <span className="chip">{t('pp_weight')} {pc(e.weight)}</span>
                    </b>
                    <span className="muted small">{p.auto ? t('pp_auto_linked') : t('pp_item_count', { n: items.length })}</span>
                  </span>
                </button>
                <span className="pp-phase-pct">
                  <ProgressBar value={e.pct} />
                  <b className="num" style={{ color: tone.text }}><Pct value={e.pct} /></b>
                </span>
              </div>

              {isOpen && (p.auto
                ? <div className="pp-auto-note"><Icon name="link" size={16} /> <span>{t('phases_auto_note', { pct: pc(systemPct) })}</span></div>
                : items.length
                  ? <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>{t('phases_subitem_col')}</th><th className="num-col">{t('pp_weight')}</th><th className="num-col">{t('phases_pct_col')}</th><th>{t('pp_note_col')}</th></tr></thead>
                      <tbody>
                        {items.map((it, ii) => (
                          <tr key={it.key}>
                            <td><b>{nm(it)}</b>{it.name_en && <span className="muted small"> · {it.name_en}</span>}</td>
                            <td className="num-col num">{pc(itemEach)}</td>
                            <td className="num-col">
                              <input className="input input-sm num-input" type="number" min={0} max={100} step={1}
                                value={it.pct} disabled={!canEdit} onChange={ev => setItemPct(pi, ii, ev.target.value)} onBlur={commit}
                                aria-label={t('phases_pct_col')} />
                            </td>
                            <td className="pp-note-cell">
                              {(canNote || (it.notes || []).length)
                                ? <button type="button" className="btn btn-sm btn-default pp-note-btn" onClick={() => setNoteModal({ pi, ii })}>
                                    <Icon name="note" size={13} /> {t('pp_notes_btn', { n: (it.notes || []).length })}
                                  </button>
                                : <span className="muted small">—</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  : <div className="table-wrap">
                    {/* legacy simple phase: no sub-items — the phase % is entered directly */}
                    <table className="table">
                      <thead><tr><th>{t('pp_weight')}</th><th className="num-col">{t('phases_pct_col')}</th></tr></thead>
                      <tbody>
                        <tr>
                          <td className="num">{pc(e.weight)}</td>
                          <td className="num-col">
                            <input className="input input-sm num-input" type="number" min={0} max={100} step={1}
                              value={p.pct} disabled={!canEdit} onChange={ev => setPhasePct(pi, ev.target.value)} onBlur={commit}
                              aria-label={t('phases_pct_col')} />
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>)}
            </Card>
            </div>
          );
        })}
        {rows.length === 0 && <p className="muted">{t('pp_empty')}</p>}
      </div>

      {noteModal && (() => {
        const it = rows[noteModal.pi]?.items?.[noteModal.ii];
        if (!it) return null;
        const pk = rows[noteModal.pi].key, ik = it.key;
        const list = it.notes || [];
        const draft = noteDraft[dkey(pk, ik)] || '';
        const busy = noteBusy === dkey(pk, ik);
        return (
          <Modal title={t('pp_notes_title', { name: nm(it) })} onClose={() => setNoteModal(null)}
            footer={<button className="btn btn-default" onClick={() => setNoteModal(null)}>{t('close')}</button>}>
            <div className="notes-thread">
              {list.length === 0 && <div className="empty">{t('notes_none')}</div>}
              {list.map(n => (
                <div key={n.id} className="note-card">
                  <div className="note-head">
                    <span className="note-author"><Icon name="user" size={13} /> {n.by_name || t('note_author_unknown')}</span>
                    {n.at && <span className="note-time muted small">{fmtDate(n.at)}</span>}
                  </div>
                  <div className="note-body" dir="auto">{n.text}</div>
                </div>
              ))}
            </div>
            {canNote && (
              <div className="note-add">
                <textarea className="input" rows={3} maxLength={2000} value={draft} placeholder={t('note_add_placeholder')}
                  onChange={ev => setDraft(pk, ik, ev.target.value)} />
                <button className="btn btn-primary" disabled={busy || !draft.trim()} onClick={() => addNote(pk, ik)}>
                  <Icon name="plus" size={14} /> {t('note_add')}
                </button>
              </div>
            )}
          </Modal>
        );
      })()}
    </div>
  );
}
