// أ إ آ = ا, ى = ي, ة = ه, and no vowel signs, so a search finds a name however it was typed (as in Users.jsx)
const plain = s => (s ?? '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
export const finder = q => { const words = plain(q).split(/\s+/).filter(Boolean); return (...texts) => { const all = plain(texts.join(' ')); return words.every(w => all.includes(w)); }; };
export const iso = s => '\u2068' + s + '\u2069';
