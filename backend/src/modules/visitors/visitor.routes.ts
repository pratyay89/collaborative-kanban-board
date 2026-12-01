import { Router } from 'express';
import { z } from 'zod';
import { validateBody } from '../../http/middleware/validate.js';
import type { VisitorService } from './visitor.service.js';

const visitSchema = z.object({ visitorId: z.uuid('visitorId must be a UUID') });

/**
 * POST /visits  { visitorId }  -> { totalVisitors, todayVisitors, online }
 * GET  /stats                  -> { totalVisitors, todayVisitors, online }
 */
export function createVisitorRouter(service: VisitorService, online: () => number): Router {
  const router = Router();

  router.post('/visits', validateBody(visitSchema), async (req, res) => {
    const stats = await service.recordVisit((req.body as z.infer<typeof visitSchema>).visitorId);
    res.set('Cache-Control', 'no-store');
    res.json({ ...stats, online: online() });
  });

  router.get('/stats', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ...(await service.getStats()), online: online() });
  });

  return router;
}
