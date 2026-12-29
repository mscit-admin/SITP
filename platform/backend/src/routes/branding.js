// /api/branding — name, logo and colour of the platform. Reading is public (the sign-in page needs it); mounted before
// requireAuth, so every changing route here names requireAuth and requireAdmin itself.
import { Router } from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { DEFAULTS, IMAGES, KEY, brandingImage, color, forAudit, image, publicBranding } from '../services/branding.js';
import { saveSettings } from '../services/settings.js';
import { notFound, parse, text } from '../utils/http.js';

const r = Router();
const admin = [requireAuth, requireAdmin];

// Control characters and half characters: jsonb refuses some of them.
// eslint-disable-next-line no-control-regex
const clean = s => s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').toWellFormed();
const line = max => (v, f) => clean(text(max)(v, f)).replace(/\s+/g, ' ').trim();
const lines = max => (v, f) => clean(text(max)(v, f)).trim();
const FIELDS = { name_ar: line(60), name_en: line(60), message_ar: lines(300), message_en: lines(300), color };

const save = async (req, res, changes) => {
  await saveSettings(req, KEY, DEFAULTS, changes, { forAudit });
  res.json(await publicBranding());
};

r.get('/', async (req, res) => res.json(await publicBranding()));
r.patch('/', admin, (req, res) => save(req, res, parse(req.body, FIELDS)));
r.delete('/', admin, (req, res) => save(req, res, DEFAULTS));

r.get('/:kind', async (req, res) => {
  const img = IMAGES.includes(req.params.kind) && await brandingImage(req.params.kind);
  if (!img) throw notFound();
  res.set({ 'Content-Type': img.type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'",
    // the address with the current fingerprint never changes its content; any other one is asked for again
    'Cache-Control': req.query.v === img.v ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.send(img.data);
});
// One picture per request, as { image: base64 }, so it fits the size limit of a request; null removes it.
r.put('/:kind', admin, (req, res) => {
  if (!IMAGES.includes(req.params.kind)) throw notFound();
  return save(req, res, { [req.params.kind]: parse(req.body, { image }).image });
});

export default r;
