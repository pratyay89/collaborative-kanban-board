import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool } from './db.js';
import { hub } from './events.js';
import {
  HttpError,
  createTask,
  createTaskSchema,
  deleteTask,
  getBoard,
  parse,
  updateTask,
  updateTaskSchema,
} from './tasks.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clientIdOf(req: Request): string | null {
  const raw = req.get('x-client-id') ?? (typeof req.query.clientId === 'string' ? req.query.clientId : undefined);
  return raw && raw.length <= 64 ? raw : null;
}

function taskId(req: Request): string {
  const id = String(req.params.id ?? '');
  if (!UUID_RE.test(id)) throw new HttpError(404, 'Task not found. It may have been deleted.');
  return id;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Simulated failures so the client's rollback path can be exercised (see README). */
async function chaos(req: Request, res: Response, next: NextFunction) {
  if (req.path === '/events' || req.path === '/health') return next();
  if (config.allowChaos) {
    const latency = Number(req.get('x-simulate-latency'));
    if (Number.isFinite(latency) && latency > 0) await sleep(Math.min(latency, 5000));
    if (req.get('x-simulate-failure') === '1') {
      res.status(503).json({ error: 'Simulated server error (failure mode is on).' });
      return;
    }
  }
  if (config.failureRate > 0 && Math.random() < config.failureRate) {
    res.status(503).json({ error: 'The server could not save this change. Try again.' });
    return;
  }
  next();
}

const CORS_HEADERS = 'Content-Type, Accept, X-Client-Id, X-Simulate-Failure, X-Simulate-Latency';

/** CORS for a frontend deployed on another origin. Origins come from CORS_ORIGIN (comma list or "*"). */
function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  const allowed = config.corsOrigins;
  if (origin && allowed.length && (allowed.includes('*') || allowed.includes(origin))) {
    res.set('Access-Control-Allow-Origin', allowed.includes('*') ? '*' : origin);
    res.vary('Origin');
    if (req.method === 'OPTIONS') {
      res.set({
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': CORS_HEADERS,
        'Access-Control-Max-Age': '86400',
      });
      res.status(204).end();
      return;
    }
  }
  next();
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { upgradeInsecureRequests: null },
      },
      // Let a separately hosted frontend (CORS_ORIGIN) read API responses.
      crossOriginResourcePolicy: { policy: config.corsOrigins.length ? 'cross-origin' : 'same-origin' },
    }),
  );
  app.use('/api', cors);
  app.use(
    compression({
      // Never buffer the event stream.
      filter: (req, res) => !req.path.startsWith('/api/events') && compression.filter(req, res),
    }),
  );
  app.use(express.json({ limit: '32kb' }));

  const api = express.Router();

  api.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, events: hub.mode, viewers: hub.size });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // Real-time stream (Server-Sent Events).
  api.get('/events', (req, res) => {
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    req.socket.setKeepAlive(true);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const id = hub.add(res, clientIdOf(req));
    req.on('close', () => hub.remove(id));
  });

  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: 600,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many requests. Slow down and try again in a minute.' },
    }),
  );
  api.use(chaos);

  api.get('/board', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await getBoard());
  });

  api.post('/tasks', async (req, res) => {
    const input = parse(createTaskSchema, req.body);
    const { task, created } = await createTask(input, clientIdOf(req));
    res.status(created ? 201 : 200).json(task);
  });

  api.patch('/tasks/:id', async (req, res) => {
    const input = parse(updateTaskSchema, req.body);
    res.json(await updateTask(taskId(req), input, clientIdOf(req)));
  });

  api.delete('/tasks/:id', async (req, res) => {
    await deleteTask(taskId(req), clientIdOf(req));
    res.status(204).end();
  });

  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Express 5 forwards rejected promises from async handlers here.
  api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    const e = err as { type?: string; code?: string; status?: number; message?: string };
    if (e.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Request body must be valid JSON' });
      return;
    }
    if (e.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request body is too large' });
      return;
    }
    if (e.code === '23514' || e.code === '22P02') {
      res.status(400).json({ error: 'Invalid task data' });
      return;
    }
    console.error('[api] unexpected error', err);
    res.status(500).json({ error: 'Unexpected server error' });
  });

  app.use('/api', api);

  // Serve the built React app (single origin: no CORS, SSE works behind any proxy).
  const here = path.dirname(fileURLToPath(import.meta.url));
  const staticDir = config.staticDir ?? path.resolve(here, '../../client/dist');
  const indexHtml = path.join(staticDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(
      '/assets',
      express.static(path.join(staticDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }),
    );
    app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.set('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else {
    app.get('/', (_req, res) => {
      res.type('text').send('API is running. Build the client (npm run build) to serve the UI from here.');
    });
  }

  return app;
}
