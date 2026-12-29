// Name, logo, colour and sign-in message of the platform (settings key `branding`). Pictures are kept as plain base64.
import { bad } from '../utils/http.js';
import { sha256 } from './crypto.js';
import { getSettings } from './settings.js';

export const KEY = 'branding';
export const DEFAULTS = { name_ar: '', name_en: '', message_ar: '', message_en: '', color: '#0e4a5a', logo: '', icon: '' };
export const IMAGES = ['logo', 'icon'];
const MAX_KB = 64;                                       // as base64 still inside the 100 kB of a JSON body

// PNG, JPEG or WebP by the first bytes; the type a browser declares proves nothing. No SVG: it can carry scripts.
function imageType(b) {
  if (b.length > 24 && b.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n' && b.toString('latin1', 12, 16) === 'IHDR') return 'image/png';
  if (b.length > 24 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 24 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 15) === 'WEBPVP8') return 'image/webp';
  return null;
}

const decode = s => { const data = Buffer.from(s, 'base64'); return { data, type: imageType(data), v: sha256(s).slice(0, 16) }; };

// Field validators for parse()
export const image = v => {
  if (v === null) return '';
  if (typeof v !== 'string' || v.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) throw bad('invalid_image');
  const { data, type } = decode(v);
  if (data.length > MAX_KB * 1024) throw bad('image_too_large', { max: MAX_KB });
  if (!type) throw bad('invalid_image');
  return v;
};

// WCAG contrast of a colour with white
export function whiteContrast(color) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
export const color = (v, f) => {
  if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw bad('invalid_field', { field: f });
  const ratio = whiteContrast(v);
  if (ratio < 4.5) throw bad('low_contrast', { field: f, ratio: Math.floor(ratio * 100) / 100 });
  return v.toLowerCase();
};

// What everybody may read: pictures as addresses that change with their content.
export async function publicBranding() {
  const s = await getSettings(KEY, DEFAULTS);
  return { ...s, ...Object.fromEntries(IMAGES.map(k => [k, s[k] ? `/api/branding/${k}?v=${decode(s[k]).v}` : null])) };
}
export async function brandingImage(kind) {
  const s = await getSettings(KEY, DEFAULTS);
  return s[kind] ? decode(s[kind]) : null;
}

// For the audit row: type, size and fingerprint in place of the bytes.
const described = o => Object.fromEntries(Object.entries(o).map(([k, v]) => {
  if (!IMAGES.includes(k) || !v) return [k, v];
  const { data, type, v: hash } = decode(v);
  return [k, `${type.slice(6).toUpperCase()}, ${Math.ceil(data.length / 1024)} kB, ${hash}`];
}));
export const forAudit = ({ before, after }) => ({ before: described(before), after: described(after) });
