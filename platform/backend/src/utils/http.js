// Errors carry a stable machine code; the frontend translates it (err_<code>) into Arabic / English.
export class HttpError extends Error {
  constructor(status, code, extra = null) { super(code); this.status = status; this.code = code; this.extra = extra; }
}
export const bad = (code, extra) => new HttpError(400, code, extra);
export const forbidden = extra => new HttpError(403, 'forbidden', extra);
export const notFound = (code = 'not_found') => new HttpError(404, code);
export const conflict = (code, extra) => new HttpError(409, code, extra);

export const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const isId = v => Number.isInteger(v) && v >= 1 && v <= 2147483647;
export function idParam(v) {
  const n = typeof v === 'string' && /^[0-9]{1,10}$/.test(v) ? Number(v) : NaN;
  if (!isId(n)) throw notFound();
  return n;
}
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  v >= '2000' && v < '2100' && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().startsWith(v);

// ---- field validators: (value, field name) → clean value, or a 400 naming the field ----
const invalid = field => bad('invalid_field', { field });
export const text = (max, { required = false } = {}) => (v, f) => {
  if (typeof v !== 'string') throw invalid(f);
  const s = v.trim();
  if (required && !s) throw bad('field_required', { field: f });
  if (s.length > max) throw bad('field_too_long', { field: f, max });
  return s;
};
export const oneOf = list => (v, f) => { if (!list.includes(v)) throw invalid(f); return v; };
export const number = (lo, hi) => (v, f) => { if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw invalid(f); return v; };
export const integer = (lo, hi) => (v, f) => { if (!Number.isInteger(v) || v < lo || v > hi) throw invalid(f); return v; };
export const bool = (v, f) => { if (typeof v !== 'boolean') throw invalid(f); return v; };
export const id = (v, f) => { if (!isId(v)) throw invalid(f); return v; };
export const requiredDate = (v, f) => { if (!isDate(v)) throw invalid(f); return v; };
export const date = (v, f) => { if (v === null || v === '') return null; if (!isDate(v)) throw invalid(f); return v; };

// Reads a request body against { field: validator }. Unknown fields are refused, never ignored.
// required: fields that must be present; partial edits pass none and need at least one field.
export function parse(body, spec, { required = [] } = {}) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const out = {};
  for (const [k, v] of Object.entries(b)) {
    if (!Object.hasOwn(spec, k)) throw bad('unknown_field', { field: k.slice(0, 60) });
    out[k] = spec[k](v, k);
  }
  for (const k of required) if (!(k in out)) throw bad('field_required', { field: k });
  if (!Object.keys(out).length) throw bad('nothing_to_change');
  return out;
}

// Direction controls that make stored text read differently on screen are dropped from every body.
export const stripBidi = s => s.replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, '');
