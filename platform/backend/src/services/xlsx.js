// Writes an Excel workbook (Office Open XML): only what the reports need, on node:zlib alone. Every text is stored as
// text, so nothing a person typed can become a formula.
import { crc32, deflateRawSync } from 'node:zlib';

const xml = s => String(s).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').slice(0, 32000).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const column = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const serial = d => Date.parse(d + 'T00:00:00Z') / 86400_000 + 25569;                          // Excel counts days from 1900

// kinds of a cell: number format, font, fill. The order is the style number.
const KINDS = { text: [0, 0, 0], head: [0, 1, 2], int: [1, 0, 0], num: [165, 0, 0], pct: [166, 0, 0], date: [164, 0, 0], title: [0, 2, 0], label: [0, 3, 0], strong: [0, 1, 0], good: [0, 4, 3], warn: [0, 5, 4], bad: [0, 6, 5] };
const kindNo = Object.fromEntries(Object.keys(KINDS).map((k, i) => [k, i]));
const font = (size, more = '') => `<font>${more.includes('<b/>') ? '<b/>' : ''}<sz val="${size}"/>${more.replace('<b/>', '') || '<color rgb="FF171717"/>'}<name val="Arial"/><family val="2"/></font>`;
const fill = c => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`;
const styles = rtl => `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="0.##"/><numFmt numFmtId="166" formatCode="0.0%"/></numFmts>
<fonts count="7">${font(10)}${font(10, '<b/>')}${font(15, '<b/>')}${font(10, '<color rgb="FF666666"/>')}${font(10, '<color rgb="FF146C43"/>')}${font(10, '<color rgb="FF8A4B00"/>')}${font(10, '<color rgb="FFB52A2A"/>')}</fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${['EDEDED', 'E4F5E9', 'FFF3DC', 'FDEEEE'].map(fill).join('')}</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${Object.keys(KINDS).length}">${Object.values(KINDS).map(([n, f, b]) => `<xf numFmtId="${n}" fontId="${f}" fillId="${b}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="${rtl ? 'right' : 'left'}" vertical="top"${n || f === 2 ? '' : ' wrapText="1"'} readingOrder="${rtl ? 2 : 0}"/></xf>`).join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

// A value, or { v, k } for a kind other than the one of its column. Percentages come as 0–100.
function cell(x, kind, ref) {
  const { v, k } = x !== null && typeof x === 'object' ? { k: kind, ...x } : { v: x, k: kind };
  if (v === null || v === undefined || v === '') return '';
  if (k === 'date') return `<c r="${ref}" s="${kindNo.date}"><v>${serial(v)}</v></c>`;
  if (typeof v === 'number') return `<c r="${ref}" s="${kindNo[k]}"><v>${k === 'pct' ? v / 100 : v}</v></c>`;
  return `<c r="${ref}" s="${kindNo[k]}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
}

// sheet: { name, columns: [{ kind, width }], head: [texts] | null, rows: [[cells]] }
function sheetXml({ columns, head, rows }, rtl) {
  const all = head ? [head.map(v => ({ v, k: 'head' })), ...rows] : rows, end = `${column(columns.length - 1)}${all.length}`;
  const bars = head && rows.length ? columns.flatMap((c, i) => (c.kind === 'pct' ? [`${column(i)}2:${column(i)}${all.length}`] : [])) : [];
  return `${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView workbookViewId="0"${rtl ? ' rightToLeft="1"' : ''}>${head ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="14"/>
<cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"/>`).join('')}</cols>
<sheetData>${all.map((r, y) => `<row r="${y + 1}">${r.map((v, i) => cell(v, columns[i].kind ?? 'text', column(i) + (y + 1))).join('')}</row>`).join('\n')}</sheetData>${head && rows.length ? `<autoFilter ref="A1:${end}"/>` : ''}${
    bars.map((ref, i) => `<conditionalFormatting sqref="${ref}"><cfRule type="dataBar" priority="${i + 1}"><dataBar><cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="FF9CC5F0"/></dataBar></cfRule></conditionalFormatting>`).join('')}
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${columns.length > 6 ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

function zip(files) {
  const out = [], list = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = deflateRawSync(raw), h = Buffer.alloc(26);
    // version 2.0, UTF-8 names, deflate, 1980-01-01: the same report gives the same bytes
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(8, 4); h.writeUInt16LE(0x21, 8);
    h.writeUInt32LE(crc32(raw), 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(raw.length, 18); h.writeUInt16LE(n.length, 22);
    out.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, tail, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(dir.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...out, dir, Buffer.from('PK\x05\x06', 'latin1'), end]);
}

// Sheet names: at most 31 characters, none of []:*?/\ and all different.
function sheetNames(sheets) {
  const used = new Set();
  return sheets.map(({ name }) => {
    const base = name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 28) || 'Sheet';
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base} ${i}`;
    used.add(n.toLowerCase());
    return n;
  });
}

export function workbook(sheets, { rtl = false } = {}) {
  const names = sheetNames(sheets), T = 'http://schemas.openxmlformats.org', R = `${T}/officeDocument/2006/relationships`, M = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const titles = sheets.map((s, i) => (s.head ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xml(names[i].replaceAll("'", "''"))}'!$1:$1</definedName>` : '')).join('');
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${T}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${M}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${M}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${M}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${T}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${T}/spreadsheetml/2006/main" xmlns:r="${R}"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${titles && `<definedNames>${titles}</definedNames>`}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${T}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', styles(rtl)],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, rtl)]),
  ]);
}
