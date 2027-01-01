// GET /api/search?q=&type=&before= — everything the signed-in person may see (services/search.js). What is typed is kept nowhere.
import { Router } from 'express';
import { searchLimiter } from '../middleware/common.js';
import { inTurn, MAX_TEXT, readSearch, searchAll, TYPES } from '../services/search.js';
import { bad, oneOf, str, stripBidi } from '../utils/http.js';

const r = Router();
r.get('/', searchLimiter, async (req, res) => {
  const { type, before } = req.query, q = stripBidi(str(req.query.q, MAX_TEXT)).replaceAll('\0', '');
  if (type !== undefined) oneOf(TYPES)(type, 'type');
  const [, rank, id] = before === undefined ? [] : /^([0-2])-(\d{1,9})$/.exec(before) ?? [];
  if (before !== undefined && (!id || !type)) throw bad('invalid_field', { field: 'before' });
  const found = await inTurn(req.user.id, () => res.closed, async () => {
    const look = await readSearch(q);
    if (!look.words.length && look.number === null) throw bad('search_short');
    return searchAll(req.user, look, { type, before: id && { rank: Number(rank), id: Number(id) } });
  });
  if (found) res.json({ results: found });
});
export default r;
