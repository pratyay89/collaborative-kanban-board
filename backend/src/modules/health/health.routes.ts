import { Router } from 'express';

export type HealthProbe = {
  /** Resolves if the database answers. */
  pingDatabase: () => Promise<void>;
  eventMode: () => string;
  viewers: () => number;
};

/** GET /health: used by the hosting platform's health check. */
export function createHealthRouter(probe: HealthProbe): Router {
  const router = Router();
  router.get('/health', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await probe.pingDatabase();
      res.json({ ok: true, database: 'up', events: probe.eventMode(), viewers: probe.viewers(), uptime: process.uptime() });
    } catch {
      res.status(503).json({ ok: false, database: 'down' });
    }
  });
  return router;
}
