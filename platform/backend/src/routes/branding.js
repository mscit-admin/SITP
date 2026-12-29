// /api/branding — name, logo and colour of the platform. Reading is public (the sign-in page needs it); mounted before
// requireAuth, so every changing route here names requireAuth and requireAdmin itself.
import { Router } from 'express';

const r = Router();

export default r;
