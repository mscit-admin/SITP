// /api/projects/:projectId — the channels of the project and their messages. Behind projectScope (middleware/scope.js).
import { Router } from 'express';
import { need, projectTx } from '../middleware/scope.js';
import { addChannel, archiveChannel, audience, changeChannel, channelName, channelPeople, listChannels, listGroups, openChannel } from '../services/chat.js';
import { signal } from '../services/live.js';
import { mayCreate } from '../services/groups.js';
import { audit } from '../services/logs.js';
import { idParam, oneOf, parse } from '../utils/http.js';
import { messageRoutes } from './chat.js';

const r = Router();
const use = need('chat.use'), manage = [use, need('channels.manage')];
const NAME = { name: channelName }, FIELDS = { ...NAME, post: oneOf(['all', 'managers']) };

r.get('/channels', use, async (req, res) => res.json({ projects: await listChannels(req.user, req.scope.projectId), groups: await listGroups(req.user, req.scope.projectId), threads: [],
  may: { groups: await mayCreate(req.user), direct: false } }));
r.get('/channels/people', use, async (req, res) => res.json({ people: await channelPeople(req.scope.projectId) }));

// fn(db, projectId) → { channel, action, change }; no change: nothing to record or to tell
const changing = async (req, fn) => {
  const { channel, to } = await projectTx(req, async db => {
    const { projectId } = req.scope, { channel, action, change } = await fn(db, projectId);
    if (!action) return { channel, to: [] };
    const to = await audience(db, { projectId });
    await audit(db, req, { projectId, action, entity: 'channel', entityId: channel.id, label: channel.name, ...change });
    return { channel, to };
  });
  signal(to, 'chat', { channel_id: channel.id });
  return { id: channel.id, name: channel.name };
};
r.post('/channels', ...manage, async (req, res) => {
  const b = parse(req.body, FIELDS, { required: ['name'] });
  res.status(201).json(await changing(req, async (db, projectId) => ({ channel: await addChannel(db, projectId, req.user, b.name, b.post), action: 'create', change: b.post === 'managers' ? { after: { post: b.post } } : {} })));
});
r.patch('/channels/:channelId', ...manage, async (req, res) => {
  const id = idParam(req.params.channelId), fields = parse(req.body, FIELDS);
  res.json(await changing(req, async (db, projectId) => {
    const { channel, change } = await changeChannel(db, projectId, id, fields);
    return { channel, action: change && 'update', change };
  }));
});
for (const action of ['archive', 'restore']) {
  r.post(`/channels/:channelId/${action}`, ...manage, async (req, res) => {
    const id = idParam(req.params.channelId);
    res.json(await changing(req, async (db, projectId) => ({ channel: await archiveChannel(db, projectId, id, action === 'archive'), action })));
  });
}
messageRoutes(r, '/channels/:channelId', { guards: [use], open: (req, db, o) => openChannel(db, req.scope, idParam(req.params.channelId), o), change: projectTx });

export default r;
