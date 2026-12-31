// The search for a person when adding someone: full name, username, email, employee number, phone, job title, department.
// Every word has to be found somewhere. Of an email only the part before the @ counts unless the word has an @ itself:
// everyone may share the rest. A phone number is found from 4 digits on, however it is written: 0912345678 finds +218 91-234 5678.
const latin = s => s.replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660);
export const search = q => {
  const s = latin(q.replaceAll('\0', '')), digits = /^[\d\s()+-]+$/.test(s) ? s.replace(/\D/g, '').replace(/^0+/, '') : '';
  return JSON.stringify({ words: s.split(/\s+/).filter(Boolean).slice(0, 8).map(w => w.replace(/[\\%_]/g, '\\$&')), digits: digits.length >= 4 ? digits : null });
};
// SQL: user `u` matches `p`, a parameter made by search()
export const FOUND = (u, p) => `(NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${p}::jsonb -> 'words') w
    WHERE pmp_plain(concat_ws(E'\\n', ${u}.full_name, ${u}.username, split_part(${u}.email, '@', 1), ${u}.employee_no, ${u}.job_title, ${u}.department)) NOT LIKE '%' || pmp_plain(w) || '%'
      AND (w NOT LIKE '%@%' OR lower(coalesce(${u}.email, '')) NOT LIKE '%' || lower(w) || '%'))
  OR regexp_replace(coalesce(${u}.phone, ''), '\\D', '', 'g') LIKE '%' || (${p}::jsonb ->> 'digits') || '%')`;
// What the results show besides the names: enough to tell two people of one name apart, without email, phone or number.
export const SHOWN = u => `${u}.id, ${u}.username, ${u}.full_name, concat_ws(' · ', nullif(${u}.job_title, ''), nullif(${u}.department, '')) AS about`;
