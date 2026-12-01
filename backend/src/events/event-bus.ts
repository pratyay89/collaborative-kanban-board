import type { Queryable } from '../db/pool.js';
import type { CommitHooks } from '../db/unit-of-work.js';
import type { Task } from '../modules/tasks/task.types.js';
import { errorMessage, type Logger } from '../utils/logger.js';
import type { TaskEvent } from './event.types.js';
import { PROBE_TYPE, type PgListener } from './pg-listener.js';
import type { SseHub } from './sse-hub.js';

export const EVENTS_CHANNEL = 'task_events';
/** Postgres limits NOTIFY payloads to 8000 bytes. Bigger events are sent as a reference. */
const MAX_NOTIFY_BYTES = 7_500;

type RefPayload = { type: 'ref'; event: 'task.created' | 'task.updated'; id: string; clientId: string | null };
type Mode = 'local' | 'pg';

export type EventBusDeps = {
  hub: SseHub;
  /** null when PG_LISTEN=off. */
  listener: PgListener | null;
  /** Loads the current task, used when an event was too big for NOTIFY. */
  loadTask: (id: string) => Promise<Task | null>;
  logger: Logger;
};

/**
 * Publishes task events to every connected client, and only for writes that commit.
 *
 * - pg mode: events are sent with pg_notify inside the transaction. Postgres delivers
 *   them only on COMMIT, in commit order, to every server instance that LISTENs.
 * - local mode (no LISTEN available): events are broadcast in-process after COMMIT.
 */
export class EventBus implements CommitHooks<TaskEvent> {
  constructor(private readonly deps: EventBusDeps) {}

  get mode(): Mode {
    return this.deps.listener?.connected ? 'pg' : 'local';
  }

  async start(): Promise<void> {
    await this.deps.listener?.start({
      onNotification: (payload) => void this.onNotification(payload),
      onReconnect: () => this.deps.hub.broadcast({ type: 'resync' }),
    });
  }

  async stop(): Promise<void> {
    await this.deps.listener?.stop();
  }

  async beforeCommit(tx: Queryable, events: TaskEvent[]): Promise<Mode> {
    const mode = this.mode;
    if (mode === 'pg') {
      for (const event of events) {
        await tx.query('SELECT pg_notify($1, $2)', [EVENTS_CHANNEL, encode(event)]);
      }
    }
    return mode;
  }

  afterCommit(events: TaskEvent[], token: unknown): void {
    if (token === 'local') for (const event of events) this.deps.hub.broadcast(event);
  }

  private async onNotification(payload: string): Promise<void> {
    try {
      const data = JSON.parse(payload) as TaskEvent | RefPayload | { type: typeof PROBE_TYPE };
      if (data.type === PROBE_TYPE) return; // another instance checking its LISTEN connection
      if (data.type !== 'ref') {
        this.deps.hub.broadcast(data);
        return;
      }
      const task = await this.deps.loadTask(data.id);
      if (!task) return; // Deleted since; its delete event follows.
      this.deps.hub.broadcast({ type: data.event, task, clientId: data.clientId });
    } catch (err) {
      this.deps.logger.error('could not handle notification', { error: errorMessage(err) });
    }
  }
}

function encode(event: TaskEvent): string {
  const payload = JSON.stringify(event);
  if (Buffer.byteLength(payload) <= MAX_NOTIFY_BYTES || event.type === 'task.deleted') return payload;
  const ref: RefPayload = { type: 'ref', event: event.type, id: event.task.id, clientId: event.clientId };
  return JSON.stringify(ref);
}
