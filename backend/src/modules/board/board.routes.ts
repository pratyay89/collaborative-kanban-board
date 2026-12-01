import { Router } from 'express';
import type { BoardService } from './board.service.js';

/** GET /board */
export function createBoardRouter(service: BoardService): Router {
  const router = Router();
  router.get('/board', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await service.getBoard());
  });
  return router;
}
