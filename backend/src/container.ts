import type { Express } from 'express';
import type pg from 'pg';
import { createApp } from './app.js';
import type { Env } from './config/env.js';
import { runMigrations } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seedIfEmpty } from './db/seed.js';
import { createTransactionRunner } from './db/unit-of-work.js';
import { EVENTS_CHANNEL, EventBus } from './events/event-bus.js';
import type { TaskEvent } from './events/event.types.js';
import { PgListener } from './events/pg-listener.js';
import { SseHub } from './events/sse-hub.js';
import { createBoardService, type BoardService } from './modules/board/board.service.js';
import { taskRepository } from './modules/tasks/task.repository.js';
import { createTaskService, type TaskService } from './modules/tasks/task.service.js';
import { visitorRepository } from './modules/visitors/visitor.repository.js';
import { createVisitorService } from './modules/visitors/visitor.service.js';
import type { Logger } from './utils/logger.js';

export type Container = {
  app: Express;
  pool: pg.Pool;
  hub: SseHub;
  bus: EventBus;
  taskService: TaskService;
  boardService: BoardService;
  /** Migrates/seeds (if enabled) and starts the event pipeline. */
  start(): Promise<void>;
  /** Closes streams, the LISTEN connection and the pool. */
  stop(): Promise<void>;
};

/** Wires every dependency together. The only place that knows the concrete implementations. */
export function buildContainer(env: Env, logger: Logger): Container {
  const pool = createPool({ url: env.db.url, ssl: env.db.ssl, max: env.db.poolMax, logger: logger.child('db') });

  const hub = new SseHub({ heartbeatMs: env.events.heartbeatMs });
  const listener =
    env.events.pgListen === 'off'
      ? null
      : new PgListener({
          url: env.db.listenUrl,
          ssl: env.db.ssl,
          channel: EVENTS_CHANNEL,
          required: env.events.pgListen === 'on',
          logger: logger.child('events'),
          probe: async (channel, payload) => {
            await pool.query('SELECT pg_notify($1, $2)', [channel, payload]);
          },
        });

  // The bus needs the task service (to resolve oversized events) and the service needs
  // the bus (to publish on commit), so the bus looks the service up lazily.
  let taskService: TaskService;
  const bus = new EventBus({ hub, listener, loadTask: (id) => taskService.findById(id), logger: logger.child('events') });
  const transaction = createTransactionRunner<TaskEvent>(pool, bus);

  taskService = createTaskService({ db: pool, transaction, repo: taskRepository });
  const boardService = createBoardService({ db: pool, repo: taskRepository });
  const visitorService = createVisitorService({
    db: pool,
    repo: visitorRepository,
    timeZone: env.statsTimeZone,
    onChange: (stats) => hub.broadcast({ type: 'stats', ...stats }),
  });

  const app = createApp({
    http: env.http,
    chaos: env.chaos,
    taskService,
    boardService,
    visitorService,
    hub,
    health: {
      pingDatabase: async () => {
        await pool.query('SELECT 1');
      },
      eventMode: () => bus.mode,
      viewers: () => hub.size,
    },
    logger,
  });

  return {
    app,
    pool,
    hub,
    bus,
    taskService,
    boardService,
    async start() {
      if (env.db.autoMigrate) await runMigrations(pool, logger.child('db'));
      if (env.db.seed) await seedIfEmpty(pool, logger.child('db'));
      hub.start();
      await bus.start();
    },
    async stop() {
      hub.stop();
      await bus.stop();
      await pool.end();
    },
  };
}
