import compression from 'compression';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import type { Env } from './config/env.js';
import { createEventsRouter } from './events/events.routes.js';
import type { SseHub } from './events/sse-hub.js';
import { chaos } from './http/middleware/chaos.js';
import { clientId } from './http/middleware/client-id.js';
import { cors } from './http/middleware/cors.js';
import { errorHandler, notFound } from './http/middleware/error-handler.js';
import { apiRateLimit } from './http/middleware/rate-limit.js';
import { requestLogger } from './http/middleware/request-logger.js';
import { createBoardRouter } from './modules/board/board.routes.js';
import type { BoardService } from './modules/board/board.service.js';
import { createHealthRouter, type HealthProbe } from './modules/health/health.routes.js';
import { createTaskRouter } from './modules/tasks/task.routes.js';
import type { TaskService } from './modules/tasks/task.service.js';
import { createVisitorRouter } from './modules/visitors/visitor.routes.js';
import type { VisitorService } from './modules/visitors/visitor.service.js';
import type { Logger } from './utils/logger.js';

export type AppDeps = {
  http: Env['http'];
  chaos: Env['chaos'];
  taskService: TaskService;
  boardService: BoardService;
  visitorService: VisitorService;
  hub: SseHub;
  health: HealthProbe;
  logger: Logger;
};

/**
 * Builds the Express app from its dependencies. No I/O happens here, so tests can
 * pass in-memory services.
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Render/Railway/Fly proxies: real client IP for rate limiting

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(requestLogger(deps.logger.child('http')));
  app.use(
    compression({
      // Never buffer the event stream.
      filter: (req, res) => !req.path.startsWith('/api/events') && compression.filter(req, res),
    }),
  );
  app.use(express.json({ limit: '32kb' }));

  const api = Router();
  api.use(cors(deps.http.corsOrigins));
  api.use(clientId);

  // Long-lived / infrastructure routes: no rate limit, never fail on purpose.
  api.use(createHealthRouter(deps.health));
  api.use(createEventsRouter(deps.hub));

  api.use(apiRateLimit(deps.http.rateLimitPerMinute));
  // The visitor counter is not part of the "may fail" demo, so it sits before chaos.
  api.use(createVisitorRouter(deps.visitorService, () => deps.hub.size));
  api.use(chaos(deps.chaos));
  api.use(createBoardRouter(deps.boardService));
  api.use(createTaskRouter(deps.taskService));

  api.use(notFound);
  app.use('/api', api);

  app.get('/', (_req, res) => {
    res.json({
      name: 'collaborative-kanban-api',
      status: 'ok',
      endpoints: [
        'GET /api/board',
        'POST /api/tasks',
        'PATCH /api/tasks/:id',
        'DELETE /api/tasks/:id',
        'GET /api/events',
        'POST /api/visits',
        'GET /api/stats',
        'GET /api/health',
      ],
    });
  });

  app.use(errorHandler(deps.logger.child('api')));
  return app;
}
