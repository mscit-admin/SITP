// The search in lists of accounts that administrators have loaded; the same rules as services/people.js on the server.
const latin = s => s.replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660);
// أ إ آ = ا, ى = ي, ة = ه, and no vowel signs, so a search finds a name however it was typed
export const plain = s => latin(s ?? '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
export function personFinder(q) {
  const s = plain(q), words = s.split(/\s+/).filter(Boolean), digits = /^[\d\s()+-]+$/.test(s) ? s.replace(/\D/g, '').replace(/^0+/, '') : '';
  return u => {
    const all = plain([u.full_name, u.username, (u.email ?? '').split('@')[0], u.employee_no, u.job_title, u.department].join('\n'));
    return words.every(w => all.includes(w) || (w.includes('@') && (u.email ?? '').toLowerCase().includes(w))) || (digits.length >= 4 && (u.phone ?? '').replace(/\D/g, '').includes(digits));
  };
}
