// People from a spreadsheet: CSV as Excel saves it, and .xlsx, read in the browser without a library. Also writes a small
// .xlsx (the template, and the list of temporary passwords). Nothing of the page in here, so the tests of the server import it.
// Errors: Error with a code (err_<code> on the page) and data.
import { plain } from './people.js';

export const LIMITS = { bytes: 1024 * 1024, people: 500, unpacked: 16 * 1024 * 1024, cell: 220, columns: 200 };
export const FIELDS = ['full_name', 'username', 'email', 'employee_no', 'phone', 'job_title', 'department', 'language'];
export const EXAMPLE = 'example.person';                // the username in the example row of the template, never imported
const fail = (code, data = {}) => { throw Object.assign(new Error(code), { code, data }); };

// ---- text files ----
// UTF-8 with or without its mark, UTF-16 ("Unicode text"), otherwise what Arabic Excel writes for plain "CSV".
export function decode(bytes) {
  const [a, b] = bytes;
  if ((a === 0xFF && b === 0xFE) || (a === 0xFE && b === 0xFF)) return new TextDecoder(a === 0xFF ? 'utf-16le' : 'utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1256').decode(bytes); }
}
// → [{ n, cells }], n: the row number Excel shows. Line breaks and separators inside quotes belong to the cell.
export function parseCsv(text, sep) {
  const rows = [];
  let cells = [], v = '', quoted = false, opened = 0;
  const cell = () => { cells.push(v); v = ''; }, row = () => { cell(); rows.push({ n: rows.length + 1, cells }); cells = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') v += c; else if (text[i + 1] === '"') { v += '"'; i++; } else quoted = false; }
    else if (c === '"' && v === '') { quoted = true; opened = rows.length + 1; }
    else if (c === sep) cell();
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row(); }
    else v += c;
  }
  if (quoted) fail('im_quotes', { row: opened });
  if (v !== '' || cells.length) row();
  return rows;
}
function readCsv(text) {
  const hint = /^sep=([,;\t])\r?\n/i.exec(text);
  if (hint) return parseCsv(text.slice(hint[0].length), hint[1]).map(r => ({ ...r, n: r.n + 1 }));
  // the separator under which most headings are recognised, for it depends on the language of Windows
  let best = null, error = null;
  for (const sep of [',', ';', '\t']) {
    try {
      const rows = parseCsv(text, sep), score = Math.max(0, ...rows.slice(0, 10).map(r => new Set(r.cells.map(fieldOf).filter(Boolean)).size));
      if (!best || score > best.score) best = { rows, score };
    } catch (e) { error ??= e; }
  }
  if (!best || (error && !best.score)) throw error;
  return best.rows;
}

// ---- .xlsx: a zip of XML files ----
const u16 = (b, i) => b[i] | (b[i + 1] << 8), u32 = (b, i) => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0;
// → read(name): the unpacked bytes or null. All reads together stay under max, counted while unpacking: what the file says of itself is not trusted.
export function unzip(bytes, max = LIMITS.unpacked) {
  let end = bytes.length - 22, left = max;
  while (end >= 0 && end > bytes.length - 65_558 && u32(bytes, end) !== 0x06054b50) end--;
  if (end < 0 || u32(bytes, end) !== 0x06054b50) fail('im_unreadable');
  const files = new Map(), text = new TextDecoder();
  let at = u32(bytes, end + 16);
  for (let i = u16(bytes, end + 10); i > 0; i--) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) fail('im_unreadable');
    const name = u16(bytes, at + 28);
    files.set(text.decode(bytes.subarray(at + 46, at + 46 + name)).toLowerCase(), { locked: u16(bytes, at + 8) & 1, method: u16(bytes, at + 10), size: u32(bytes, at + 20), at: u32(bytes, at + 42) });
    at += 46 + name + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return async name => {
    const f = files.get(name.toLowerCase());
    if (!f) return null;
    const from = f.at + 30 + u16(bytes, f.at + 26) + u16(bytes, f.at + 28), data = bytes.subarray(from, from + f.size);
    if (f.locked || ![0, 8].includes(f.method) || u32(bytes, f.at) !== 0x04034b50 || data.length !== f.size) fail('im_unreadable');
    if (!f.method) { if ((left -= data.length) < 0) fail('im_unpacked'); return data; }
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
    for (;;) {
      const { done, value } = await reader.read().catch(() => fail('im_unreadable'));
      if (done) break;
      if ((left -= value.length) < 0) { reader.cancel().catch(() => {}); fail('im_unpacked'); }
      parts.push(value);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  };
}
const byDom = xml => {
  const d = new DOMParser().parseFromString(xml, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) fail('im_unreadable');
  return d;
};
const all = (el, name) => [...el.getElementsByTagNameNS('*', name)];
const attr = (el, name) => [...(el?.attributes ?? [])].find(a => a.localName === name)?.value ?? null;
const columnNo = ref => { let n = 0; for (const c of /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? '') n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
// The digits of a number, never 1.2E+9, with the zeros in front that its format shows (0000000000).
const digits = (v, format) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  if (!Number.isInteger(n)) return String(n);
  const s = BigInt(Math.abs(n)).toString();
  return (n < 0 ? '-' : '') + (/^0+$/.test(format ?? '') ? s.padStart(format.length, '0') : s);
};
// parseXml: text → document, for tests outside a browser
export async function readXlsx(bytes, parseXml = byDom) {
  const read = unzip(bytes), xml = async name => {
    const b = await read(name);
    if (!b) return null;
    const s = decode(b);
    if (/<!(DOCTYPE|ENTITY)/i.test(s)) fail('im_unreadable');               // no spreadsheet program writes one
    return parseXml(s);
  };
  const book = await xml('xl/workbook.xml'), links = await xml('xl/_rels/workbook.xml.rels');
  if (!book || !links) fail('im_unreadable');
  const sheets = all(book, 'sheet'), sheet = sheets.find(s => !/hidden/i.test(attr(s, 'state') ?? '')) ?? sheets[0];
  const target = attr(all(links, 'Relationship').find(l => attr(l, 'Id') === attr(sheet, 'id')), 'Target');
  const page = target && await xml(target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, ''));
  if (!page) fail('im_unreadable');
  const words = el => all(el, 't').filter(t => t.parentNode?.localName !== 'rPh').map(t => t.textContent).join('');
  const strings = await xml('xl/sharedStrings.xml'), shared = strings ? all(strings, 'si').map(words) : [];
  const styles = await xml('xl/styles.xml'), codes = new Map(styles ? all(styles, 'numFmt').map(f => [attr(f, 'numFmtId'), attr(f, 'formatCode')]) : []);
  const formats = styles ? all(all(styles, 'cellXfs')[0] ?? styles, 'xf').map(x => codes.get(attr(x, 'numFmtId'))) : [];
  let last = 0;
  return all(page, 'row').map(row => {
    const cells = [];
    let next = 0;
    last = Number(attr(row, 'r')) || last + 1;
    for (const c of all(row, 'c')) {
      const at = attr(c, 'r') ? columnNo(attr(c, 'r')) : next, type = attr(c, 't') ?? 'n', v = all(c, 'v')[0]?.textContent ?? '';
      next = at + 1;
      if (at < 0 || at >= LIMITS.columns) continue;
      cells[at] = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? words(c) : type === 'n' && v !== '' ? digits(v, formats[Number(attr(c, 's') ?? 0)]) : type === 'e' ? '' : v;
    }
    return { n: last, cells: Array.from(cells, x => x ?? '') };
  });
}

// ---- headings and people ----
const HEADINGS = {
  full_name: ['الاسم الكامل', 'الاسم', 'الاسم الثلاثي', 'الاسم الرباعي', 'اسم الموظف', 'full name', 'name', 'employee name', 'display name'],
  username: ['اسم المستخدم', 'اسم الدخول', 'المستخدم', 'username', 'user', 'login', 'login name'],
  email: ['البريد الإلكتروني', 'البريد', 'الإيميل', 'إيميل', 'email', 'email address', 'mail'],
  employee_no: ['الرقم الوظيفي', 'رقم الموظف', 'employee number', 'employee no', 'employee id', 'emp no', 'staff number', 'staff no', 'staff id'],
  phone: ['الهاتف', 'رقم الهاتف', 'هاتف', 'الجوال', 'رقم الجوال', 'الموبايل', 'النقال', 'رقم النقال', 'phone', 'phone number', 'mobile', 'mobile number', 'mobile phone', 'telephone', 'tel'],
  job_title: ['المسمى الوظيفي', 'المسمى', 'الوظيفة', 'job title', 'job', 'position'],
  department: ['الإدارة', 'القسم', 'department', 'dept', 'division'],
  language: ['اللغة', 'لغة', 'language', 'lang'],
};
const bare = s => plain(s).replace(/[^\p{L}\p{N}]+/gu, '');
const KNOWN = new Map(Object.entries(HEADINGS).flatMap(([f, names]) => names.map(n => [bare(n), f])));
export const fieldOf = heading => KNOWN.get(bare(heading)) ?? null;
const LANGUAGES = new Map([['ar', ['ar', 'arabic', 'العربية', 'عربي', 'عربية']], ['en', ['en', 'english', 'الإنجليزية', 'إنجليزي', 'إنجليزية']]].flatMap(([l, names]) => names.map(n => [bare(n), l])));

// One line of plain text. ="0012" is how some programs keep the zeros in a CSV; '+218 is how others keep a formula out.
// Longer cells are cut, still too long for every field, so the server says so.
// eslint-disable-next-line no-control-regex
const clean = s => String(s ?? '').replace(/^="(.*)"$/s, '$1').replace(/^'(?=[=+\-@])/, '').replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '').replace(/[\s\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, LIMITS.cell);

// → { users: [{ row, full_name, … }], ignored: [headings] }. Empty cells are left out.
export function people(rows) {
  const filled = rows.map(r => ({ n: r.n, cells: r.cells.map(clean) })).filter(r => r.cells.some(Boolean));
  if (!filled.length) fail('im_empty');
  // the headings may stand under a title
  const at = filled.slice(0, 10).findIndex(r => ['full_name', 'username'].every(f => r.cells.some(c => fieldOf(c) === f)));
  if (at < 0) fail('im_headings');
  const fields = filled[at].cells.map(fieldOf), twice = fields.find((f, i) => f && fields.indexOf(f) !== i);
  if (twice) fail('im_column_twice', { field: twice });
  const users = filled.slice(at + 1).flatMap(r => {
    const u = {};
    fields.forEach((f, i) => { if (f && r.cells[i]) u[f] = f === 'language' ? LANGUAGES.get(bare(r.cells[i])) ?? r.cells[i] : r.cells[i]; });
    return Object.keys(u).length ? [{ row: r.n, ...u }] : [];
  });
  if (!users.length) fail('im_empty');
  if (users.length > LIMITS.people) fail('im_too_many', { n: users.length, max: LIMITS.people });
  return { users, ignored: filled[at].cells.filter((c, i) => c && !fields[i]) };
}
export async function readPeople(bytes, parseXml) {
  if (!bytes.length) fail('im_empty');
  if (bytes.length > LIMITS.bytes) fail('im_too_big');
  if (u32(bytes, 0) === 0xE011CFD0) fail('im_old_excel');                                     // .xls, or an .xlsx with a password
  return people(bytes[0] === 0x50 && bytes[1] === 0x4B ? await readXlsx(bytes, parseXml) : readCsv(decode(bytes)));
}

// What no single batch can see. checked: the answers of the server for the whole file, [{ row, user, problems }]
export function acrossFile(checked) {
  const first = { username: new Map(), email: new Map(), employee_no: new Map() };
  return checked.map(x => {
    const problems = x.user.username === EXAMPLE ? [...x.problems, { field: 'username', code: 'example_row' }] : [...x.problems];
    for (const [field, seen] of Object.entries(first)) {
      const v = x.user[field]?.toLowerCase();
      if (!v) continue;
      if (!seen.has(v)) seen.set(v, x.row);
      else if (!problems.some(p => p.field === field && p.code === 'repeated_in_file')) problems.push({ field, code: 'repeated_in_file', row: seen.get(v) });
    }
    return { ...x, problems };
  });
}
// Requests are limited in people and in bytes (Arabic letters take two).
export function batches(users, count, bytes = 80_000) {
  const out = [], size = new TextEncoder();
  let now = [], sum = 0;
  for (const u of users) {
    const n = size.encode(JSON.stringify(u)).length + 1;
    if (now.length && (now.length === count || sum + n > bytes)) { out.push(now); now = []; sum = 0; }
    now.push(u); sum += n;
  }
  return now.length ? [...out, now] : out;
}

// ---- writing ----
const crc = bytes => { let c = -1; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0); } return ~c >>> 0; };
const escape = s => String(s ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// One sheet, every cell and every column in the Text format: what is typed below keeps its zeros, and nothing becomes a formula.
export function writeXlsx({ name, head, rows, rtl = false }) {
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', T = 'http://schemas.openxmlformats.org', R = `${T}/officeDocument/2006/relationships`, M = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const width = i => Math.min(50, Math.max(14, ...[head, ...rows].map(r => String(r[i] ?? '').length + 3)));
  const line = (r, y, s) => `<row r="${y}">${r.map((v, i) => `<c r="${String.fromCharCode(65 + i)}${y}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${escape(v)}</t></is></c>`).join('')}</row>`;
  const files = [
    ['[Content_Types].xml', `<Types xmlns="${T}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${M}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${M}.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${M}.worksheet+xml"/></Types>`],
    ['_rels/.rels', `<Relationships xmlns="${T}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<workbook xmlns="${T}/spreadsheetml/2006/main" xmlns:r="${R}"><sheets><sheet name="${escape(name.replace(/[[\]:*?/\\']/g, ' ').slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${T}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<styleSheet xmlns="${T}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `<worksheet xmlns="${T}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${rtl ? ' rightToLeft="1"' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${head.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${width(i)}" style="1" customWidth="1"/>`).join('')}</cols><sheetData>${[line(head, 1, 2), ...rows.map((r, i) => line(r, i + 2, 1))].join('')}</sheetData></worksheet>`],
  ];
  // a zip without compression: the file is small, and this needs no library
  const text = new TextEncoder(), parts = [], list = [];
  const le = (...pairs) => Uint8Array.from(pairs.flatMap(([v, n]) => Array.from({ length: n }, (_, i) => (v >>> (8 * i)) & 255)));
  let at = 0, dir = 0;
  for (const [path, xml] of files) {
    const n = text.encode(path), data = text.encode(X + xml), h = le([20, 2], [0x800, 2], [0, 2], [0, 2], [0x21, 2], [crc(data), 4], [data.length, 4], [data.length, 4], [n.length, 2], [0, 2]);
    parts.push(le([0x04034b50, 4]), h, n, data);
    list.push(le([0x02014b50, 4], [20, 2]), h, le([0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), n);
    at += 30 + n.length + data.length; dir += 46 + n.length;
  }
  const out = [...parts, ...list, le([0x06054b50, 4], [0, 4], [files.length, 2], [files.length, 2], [dir, 4], [at, 4], [0, 2])], bytes = new Uint8Array(out.reduce((s, p) => s + p.length, 0));
  let i = 0;
  for (const p of out) { bytes.set(p, i); i += p.length; }
  return bytes;
}
