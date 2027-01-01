import { useState } from 'react';
import { Area, Confirm, Field, Form, Input, Loaded, useLoad, useToast } from '../../components/ui.jsx';
import Icon from '../../components/Icon.jsx';
import { builtIn, useI18n } from '../../i18n/index.jsx';
import { api } from '../../lib/api.js';
import { DEFAULT_ICON, Logo, contrast, isColor, readable, shades, useBranding, PRESETS } from '../../lib/branding.jsx';

const TEXTS = ['name_ar', 'name_en', 'message_ar', 'message_en', 'color'], IMAGES = ['logo', 'icon'];
const MAX = 64 * 1024, fail = code => Object.assign(new Error(code), { code });
const read = file => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });

// The chosen file → a data: address of at most 64 kB. Always drawn again: that also drops what a photo carries besides
// the picture (place, camera). data: and not blob:, because of the Content-Security-Policy.
async function preparePicture(file, kind) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw fail('invalid_image');
  if (file.size > 15 * 1024 * 1024) throw fail('image_source_large');
  const img = new Image();
  try { img.src = await read(file); await img.decode(); } catch { throw fail('invalid_image'); }
  const w = img.naturalWidth, h = img.naturalHeight, square = kind === 'icon', side = Math.max(w, h);
  for (let scale = Math.min(1, (square ? 192 : 640) / side); scale * side >= 16; scale *= 0.8) {
    const canvas = document.createElement('canvas'), dw = Math.max(1, Math.round(w * scale)), dh = Math.max(1, Math.round(h * scale));
    canvas.width = square ? Math.max(dw, dh) : dw; canvas.height = square ? Math.max(dw, dh) : dh;
    const c = canvas.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
    // JPEG has no transparency, so only for a picture without any
    const opaque = c.getImageData(0, 0, canvas.width, canvas.height).data.every((v, i) => i % 4 < 3 || v === 255);
    for (const [type, quality] of [['image/png'], ['image/webp', 0.9], ...(opaque ? [['image/jpeg', 0.88]] : [])]) {
      const url = canvas.toDataURL(type, quality);                                       // a browser that cannot write WebP gives PNG
      if (url.startsWith('data:' + type) && atob(url.slice(url.indexOf(',') + 1)).length <= MAX) return url;
    }
  }
  throw fail('invalid_image');
}

const picked = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));

export default function Branding() {
  const { t } = useI18n();
  const state = useLoad(() => api.get('/branding'), []);
  return <><div className="head"><h1>{t('adm_branding')}</h1></div><Loaded state={state}>{d => <Editor initial={d} />}</Loaded></>;
}

function Editor({ initial }) {
  const { t, lang } = useI18n(), { show, attempt } = useToast(), { apply } = useBranding();
  // logo and icon hold an address on the server, a data: address of a new picture, or null
  const [saved, setSaved] = useState(initial), [f, setF] = useState(initial);
  const [shown, setShown] = useState(lang), [ask, setAsk] = useState(false);
  const on = k => v => setF(x => ({ ...x, [k]: v }));
  const took = r => { apply(r); setSaved(r); };
  const changed = [...TEXTS, ...IMAGES].some(k => f[k] !== saved[k]);

  const save = async () => {
    const r = await api.patch('/branding', picked(f, TEXTS));
    took(r); setF(x => ({ ...x, ...picked(r, TEXTS) }));
    for (const k of IMAGES) {
      if (f[k] === saved[k]) continue;
      const i = await api.put('/branding/' + k, { image: f[k] && f[k].slice(f[k].indexOf(',') + 1) });
      took(i); on(k)(i[k]);
    }
    show(t('saved'));
  };
  const restore = async () => {
    const r = await attempt(() => api.del('/branding'));
    if (r) { took(r); setF(r); }
    setAsk(false);
  };
  return (
    <div className="br">
      <div className="card">
        <Form onSubmit={save}>
          <section><h2>{t('br_names')}</h2>
            <Input label={t('br_name_ar')} hint={t('br_name_hint')} dir="rtl" lang="ar" maxLength={60} placeholder={builtIn('ar')} value={f.name_ar} onChange={on('name_ar')} />
            <Input label={t('br_name_en')} hint={t('br_name_hint')} dir="ltr" lang="en" maxLength={60} placeholder={builtIn('en')} value={f.name_en} onChange={on('name_en')} />
            <Area label={t('br_message_ar')} dir="rtl" lang="ar" rows={2} maxLength={300} value={f.message_ar} onChange={on('message_ar')} />
            <Area label={t('br_message_en')} dir="ltr" lang="en" rows={2} maxLength={300} value={f.message_en} onChange={on('message_en')} />
            <p className="muted small">{t('br_message_note')}</p>
          </section>
          <section><h2>{t('br_look')}</h2>
            <Colour value={f.color} onChange={on('color')} />
            <Picture kind="logo" value={f.logo} onChange={on('logo')} />
            <Picture kind="icon" value={f.icon} onChange={on('icon')} />
            <p className="muted small">{t('br_formats')}</p>
          </section>
          {changed && <p className="notice" role="status">{t('br_unsaved')}</p>}
        </Form>
        <button className="link" onClick={() => setAsk(true)}>{t('br_restore')}</button>
      </div>
      <aside className="br-side" aria-label={t('br_preview')}>
        <div className="row between block"><h2>{t('br_preview')}</h2><span className="seg" role="group" aria-label={t('br_preview_lang')}>
          {[['ar', 'العربية'], ['en', 'English']].map(([l, name]) => <button key={l} type="button" lang={l} className="btn small" aria-pressed={shown === l} onClick={() => setShown(l)}>{name}</button>)}</span></div>
        <Preview brand={{ ...f, color: isColor(f.color) ? f.color.toLowerCase() : saved.color }} lang={shown} />
      </aside>
      {ask && <Confirm title={t('br_restore')} note={t('br_restore_note')} action={t('confirm')} onClose={() => setAsk(false)} onConfirm={restore} />}
    </div>
  );
}

function Colour({ value, onChange }) {
  const { t } = useI18n(), ok = isColor(value), ratio = ok ? contrast(value) : 0;
  return (
    <Field label={t('br_color')}>{id => <>
      <div className="br-color">
        <input id={id} type="color" value={ok ? value.toLowerCase() : '#000000'} onChange={e => onChange(e.target.value)} />
        <input type="text" dir="ltr" aria-label={t('br_color_code')} maxLength={7} spellCheck={false} value={value} onChange={e => onChange(e.target.value.trim())} />
        {ok && ratio < 4.5 && <button type="button" className="btn small" onClick={() => onChange(readable(value, '#ffffff'))}>{t('br_darker')}</button>}
      </div>
      <div className="br-presets" role="group" aria-label={t('br_presets')}>{PRESETS.map(([k, c]) => <button key={k} type="button" className="btn small" aria-pressed={value.toLowerCase() === c} onClick={() => onChange(c)}><i style={{ background: c }} />{t('br_p_' + k)}</button>)}</div>
      <small className={ok && ratio >= 4.5 ? 'muted' : 'bad-text'} role="status">{ok ? <>{t('br_contrast')} <bdi className="num">{(Math.floor(ratio * 100) / 100).toFixed(2)}:1</bdi> – {t(ratio >= 4.5 ? 'br_contrast_ok' : 'br_contrast_low')}</> : t('br_color_format')}</small>
    </>}</Field>
  );
}

function Picture({ kind, value, onChange }) {
  const { t, errText } = useI18n(), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const choose = async e => {
    const file = e.target.files[0];
    e.target.value = '';                                                                // the same file can be chosen again
    if (!file) return;
    setBusy(true); setError(null);
    try { onChange(await preparePicture(file, kind)); } catch (x) { setError(x); } finally { setBusy(false); }
  };
  const src = value ?? (kind === 'icon' ? DEFAULT_ICON : null);
  return (
    <div className="br-image" role="group" aria-label={t('br_' + kind)}>
      <div className="shown">{src ? <img src={src} alt={t(value ? 'br_' + kind : 'br_default_icon')} /> : <span className="muted small">{t('br_no_logo')}</span>}</div>
      <div><strong>{t('br_' + kind)}</strong><p className="muted small">{t(`br_${kind}_hint`)}</p>
        <div className="row"><label className="btn small">{t('br_choose')}<input type="file" accept="image/png,image/jpeg,image/webp" aria-label={`${t('br_choose')}: ${t('br_' + kind)}`} disabled={busy} onChange={choose} /></label>
          {value && <button type="button" className="btn small" aria-label={`${t('remove')}: ${t('br_' + kind)}`} onClick={() => { setError(null); onChange(null); }}>{t('remove')}</button>}</div>
        {error && <p className="bad-text small" role="alert">{errText(error)}</p>}</div>
    </div>
  );
}

// Uses the classes of the real sidebar and sign-in page, so it cannot drift from them.
function Preview({ brand, lang }) {
  const { t } = useI18n(), name = brand['name_' + lang].trim() || builtIn(lang), message = brand['message_' + lang].trim();
  return (
    <div style={shades(brand.color)}>
      <p className="muted small">{t('br_top')}</p>
      <div className="br-shot" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
        <div className="br-tab"><img src={brand.icon ?? DEFAULT_ICON} alt="" /><span>{name}</span></div>
        <div className="br-side-shot side-like"><span className="side-brand">{brand.logo ? <Logo src={brand.logo} /> : <span className="side-mark">{[...name.trim()][0]}</span>}<strong>{name}</strong></span><span className="side-link active"><Icon name="projects" /><span>{builtIn(lang, 'projects')}</span></span></div>
      </div>
      <p className="muted small">{t('br_signin')}</p>
      <div className="br-shot" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
        <div className="auth"><div className="card">
          <div className="auth-head"><Logo src={brand.logo} /><p className="brand">{name}</p>{message && <p className="muted pre">{message}</p>}</div>
          <div className="br-fake" /><div className="br-fake" /><span className="btn primary">{builtIn(lang, 'sign_in')}</span>
        </div></div>
      </div>
    </div>
  );
}
