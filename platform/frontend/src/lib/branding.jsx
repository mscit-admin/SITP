import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import '../styles/branding.css';
import { api } from './api.js';

export const DEFAULT_COLOR = '#163a63';
export const DEFAULT_ICON = '/favicon.svg';
const DEFAULTS = { name_ar: '', name_en: '', message_ar: '', message_en: '', color: DEFAULT_COLOR, logo: null, icon: null };

// ---- colour ----
export const isColor = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const hex = v => '#' + v.map(x => Math.floor(x).toString(16).padStart(2, '0')).join('');
const luminance = c => { const [r, g, b] = rgb(c).map(x => x / 255).map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b = '#ffffff') => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// The same hue, darkened until it reads on every given background
export function readable(color, ...backgrounds) {
  let c = color;
  while (backgrounds.some(b => contrast(c, b) < 4.5)) c = hex(rgb(c).map(x => x * 0.96));
  return c;
}
// For the branding page: colours institutions use, all readable under white text.
export const PRESETS = [['navy', DEFAULT_COLOR], ['green', '#14532d'], ['teal', '#0b4f5c'], ['burgundy', '#6b1d2e'], ['slate', '#334155'], ['black', '#1f2328']];
// accent: fills under white text; dark: their hover; nav: the dark frame; soft: light backgrounds; ink: the accent as text on light backgrounds
export function shades(color) {
  const v = (accent, dark, soft, ink) => ({ '--accent': accent, '--accent-dark': dark, '--nav': dark, '--accent-soft': soft, '--accent-ink': ink });
  if (color === DEFAULT_COLOR) return v(color, '#0f2a49', '#e6edf5', color);             // as in app.css
  const soft = hex(rgb(color).map(x => 255 - (255 - x) * 0.11));
  return v(color, hex(rgb(color).map(x => x * 0.73)), soft, readable(color, soft, '#f3f6fa'));
}

// ---- what is shown now ----
// Checked again here: the copy in the browser may be damaged or from another version.
function valid(b) {
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const image = (v, kind) => (typeof v === 'string' && new RegExp(`^/api/branding/${kind}\\?v=[0-9a-f]{16}$`).test(v) ? v : null);
  return { name_ar: text(b.name_ar, 60), name_en: text(b.name_en, 60), message_ar: text(b.message_ar, 300), message_en: text(b.message_en, 300),
    color: isColor(b.color) && contrast(b.color) >= 4.5 ? b.color.toLowerCase() : DEFAULT_COLOR, logo: image(b.logo, 'logo'), icon: image(b.icon, 'icon') };
}
const KEY = 'pmp.branding';
const stored = () => { try { const b = JSON.parse(localStorage.getItem(KEY)); return b && typeof b === 'object' ? valid(b) : null; } catch { return null; } };

const Ctx = createContext(null);
export const useBranding = () => useContext(Ctx);

// Starts with the last branding this browser saw, so its name and colour do not change while loading. `ready` is false
// only on a first visit until the server answers. When the server cannot tell: the last one seen, else the built-in one.
export function BrandingProvider({ children }) {
  const [state, setState] = useState(() => { const b = stored(); return { brand: b ?? DEFAULTS, ready: !!b }; });
  const { brand, ready } = state;
  const apply = useCallback(b => {
    const brand = valid(b);
    try { localStorage.setItem(KEY, JSON.stringify(brand)); } catch { /* private mode */ }
    setState({ brand, ready: true });
  }, []);
  useEffect(() => {
    const proceed = () => setState(s => (s.ready ? s : { ...s, ready: true })), id = setTimeout(proceed, 2000);
    api.get('/branding').then(apply, proceed).finally(() => clearTimeout(id));
    return () => clearTimeout(id);
  }, [apply]);
  useLayoutEffect(() => {
    for (const [k, v] of Object.entries(shades(brand.color))) document.documentElement.style.setProperty(k, v);
  }, [brand.color]);
  useLayoutEffect(() => { if (ready) document.querySelector('link[rel=icon]').href = brand.icon ?? DEFAULT_ICON; }, [brand.icon, ready]);
  const value = useMemo(() => ({ ...brand, ready, apply }), [brand, ready, apply]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// The name always stands next to it, so it has no text of its own. A picture that cannot be read is left out.
export function Logo({ src }) {
  const [failed, setFailed] = useState(null);
  return src && src !== failed ? <img className="logo" src={src} alt="" onError={() => setFailed(src)} /> : null;
}
