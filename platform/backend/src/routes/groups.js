// The routes that manage private channels, the same for their owners (/api/chat) and for system administrators (/api/chat-admin).
import { tx } from '../db/pool.js';
import { rolesWith } from '../services/access.js';
import { channelName, groupPeople } from '../services/chat.js';
import { addMembers, archiveGroup, changeGroup, createGroup, groupDetail, mayCreate, MAX_MEMBERS, removeMember, setOwner } from '../services/groups.js';
import { signal } from '../services/live.js';
import { bad, bool, forbidden, id, idParam, oneOf, parse } from '../utils/http.js';

const ids = (v, f) => { if (!Array.isArray(v) || v.length > MAX_MEMBERS) throw bad('invalid_field', { field: f }); return [...new Set(v.map(x => id(x, f)))]; };
const FIELDS = { name: channelName, post: oneOf(['all', 'managers']) };

export function groupRoutes(r) {
  // fn(db) → the group; extra: people to tell although they are no longer in it
  const changing = async (req, fn, extra = []) => {
    await rolesWith('chat.use');                         // read before the transaction takes its connection
    const { g, to } = await tx(async db => { const g = await fn(db); return { g, to: await groupPeople(db, g.id) }; });
    signal([...to, ...extra], 'chat', { group_id: g.id });
    return { id: g.id, name: g.name };
  };
  r.post('/groups', async (req, res) => {
    const b = parse(req.body, { ...FIELDS, members: ids, project_id: (v, f) => (v === null ? null : id(v, f)), ...(req.user.is_system_admin ? { owner: id } : {}) }, { required: ['name'] });
    if (!(await mayCreate(req.user, b.project_id))) throw forbidden({ reason: 'no_groups' });
    res.status(201).json(await changing(req, db => createGroup(db, req, b)));
  });
  r.get('/groups/:id', async (req, res) => res.json(await groupDetail(req.user, idParam(req.params.id))));
  r.patch('/groups/:id', async (req, res) => {
    const g = idParam(req.params.id), b = parse(req.body, FIELDS);
    res.json(await changing(req, db => changeGroup(db, req, g, b)));
  });
  for (const action of ['archive', 'restore']) r.post(`/groups/:id/${action}`, async (req, res) => {
    const g = idParam(req.params.id);
    res.json(await changing(req, db => archiveGroup(db, req, g, action === 'archive')));
  });
  r.post('/groups/:id/members', async (req, res) => {
    const g = idParam(req.params.id), b = parse(req.body, { user_ids: ids }, { required: ['user_ids'] });
    res.json(await changing(req, db => addMembers(db, req, g, b.user_ids)));
  });
  r.patch('/groups/:id/members/:userId', async (req, res) => {
    const g = idParam(req.params.id), u = idParam(req.params.userId), b = parse(req.body, { is_owner: bool }, { required: ['is_owner'] });
    res.json(await changing(req, db => setOwner(db, req, g, u, b.is_owner)));
  });
  r.delete('/groups/:id/members/:userId', async (req, res) => {
    const g = idParam(req.params.id), u = idParam(req.params.userId);
    res.json(await changing(req, db => removeMember(db, req, g, u), [u]));
  });
}
