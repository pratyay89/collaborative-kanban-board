import { Router } from 'express';
import type { SseHub } from './sse-hub.js';

/** GET /events: the Server-Sent Events stream of board changes. */
export function createEventsRouter(hub: SseHub): Router {
  const router = Router();
  router.get('/events', (req, res) => {
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    req.socket.setKeepAlive(true);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // disable proxy buffering (nginx, Render)
    });
    const id = hub.add(res, res.locals.clientId);
    req.on('close', () => hub.remove(id));
  });
  return router;
}
