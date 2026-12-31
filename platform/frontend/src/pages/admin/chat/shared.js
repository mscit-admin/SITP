import { plain } from '../../../lib/people.js';

export const finder = q => { const words = plain(q).split(/\s+/).filter(Boolean); return (...texts) => { const all = plain(texts.join(' ')); return words.every(w => all.includes(w)); }; };
export const iso = s => '\u2068' + s + '\u2069';
