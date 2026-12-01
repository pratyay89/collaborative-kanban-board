import type { Response } from 'express';
import pg from 'pg';
import { config } from './config.js';
import { pool, rowToTask, sslOption, type TaskRow } from './db.js';
import type { TaskEvent } from './types.js';

const CHANNEL = 'task_events';
const MAX_NOTIFY_BYTES = 7_500; // Postgres NOTIFY payload limit is 8000 bytes.
const MAX_BUFFERED_BYTES = 1_000_000; // Drop slow consumers; they reconnect and resync.

type StreamMessage =
  TaskEvent | { type: 'ready'; connectionId: string } | { type: 'presence'; count: number } | { type: 'resync' };

type Connection = { id: string; res: Response; clientId: string | null };

/**
 * Fans board events out to every open Server-Sent Events stream.
 *
 * Local mode: events are broadcast in-process right after the transaction commits.
 * pg mode: events are sent with pg_notify inside the transaction, so they are only
 * delivered if it commits, arrive in commit order, and reach every server instance.
 */
class EventHub {
  private connections = new Map<string, Connection>();
  private seq = 0;
  private nextId = 1;
  private heartbeat?: NodeJS.Timeout;
  private presenceTimer?: NodeJS.Timeout;
  private listener?: pg.Client;
  private reconnectTimer?: NodeJS.Timeout;
  private stopped = false;
  mode: 'local' | 'pg' = 'local';

  async start(): Promise<void> {
    this.heartbeat = setInterval(() => this.writeAll(': ping\n\n'), config.heartbeatMs);
    this.heartbeat.unref();
    if (config.pgListen !== 'off') await this.connectListener(true);
  }

  private async connectListener(initial: boolean): Promise<void> {
    const url = process.env.DATABASE_LISTEN_URL ?? config.databaseUrl;
    const client = new pg.Client({ connectionString: url, ssl: sslOption(url) });
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
    } catch (err) {
      await client.end().catch(() => undefined);
      const msg = err instanceof Error ? err.message : String(err);
      if (config.pgListen === 'on' && initial) throw err;
      console.warn(`[events] LISTEN unavailable (${msg}); using in-process fan-out`);
      this.mode = 'local';
      if (!initial) this.scheduleReconnect();
      return;
    }
    client.on('notification', (msg) => {
      if (msg.channel === CHANNEL && msg.payload) void this.onNotification(msg.payload);
    });
    const onDown = (err?: Error) => {
      if (this.listener !== client) return;
      console.warn('[events] LISTEN connection lost', err?.message ?? '');
      this.listener = undefined;
      this.mode = 'local';
      client.removeAllListeners();
      client.end().catch(() => undefined);
      this.scheduleReconnect();
    };
    client.on('error', onDown);
    client.on('end', () => onDown());
    this.listener = client;
    this.mode = 'pg';
    console.log('[events] using Postgres LISTEN/NOTIFY fan-out');
    // Anything published while we were disconnected may have been missed.
    if (!initial) this.broadcast({ type: 'resync' });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connectListener(false);
    }, 3_000);
    this.reconnectTimer.unref();
  }

  private async onNotification(payload: string): Promise<void> {
    try {
      const data = JSON.parse(payload) as
        TaskEvent | { type: 'ref'; event: TaskEvent['type']; id: string; clientId: string | null };
      if (data.type !== 'ref') {
        this.broadcast(data);
        return;
      }
      // Payload was too large for NOTIFY: load the current row instead.
      const { rows } = await pool.query<TaskRow>('SELECT * FROM tasks WHERE id = $1', [data.id]);
      const row = rows[0];
      if (!row) return; // Deleted since; its delete event follows.
      this.broadcast({ type: data.event as 'task.updated', task: rowToTask(row), clientId: data.clientId });
    } catch (err) {
      console.error('[events] bad notification', err);
    }
  }

  /** Called inside the transaction, just before COMMIT. */
  async beforeCommit(tx: pg.PoolClient, events: TaskEvent[]): Promise<void> {
    if (this.mode !== 'pg') return;
    for (const event of events) {
      let payload = JSON.stringify(event);
      if (Buffer.byteLength(payload) > MAX_NOTIFY_BYTES && event.type !== 'task.deleted') {
        payload = JSON.stringify({ type: 'ref', event: event.type, id: event.task.id, clientId: event.clientId });
      }
      await tx.query('SELECT pg_notify($1, $2)', [CHANNEL, payload]);
    }
  }

  /** Called after COMMIT succeeded. */
  afterCommit(events: TaskEvent[], modeAtCommit: 'local' | 'pg'): void {
    if (modeAtCommit === 'local') for (const event of events) this.broadcast(event);
  }

  add(res: Response, clientId: string | null): string {
    const id = String(this.nextId++);
    this.connections.set(id, { id, res, clientId });
    res.write(`retry: 2000\n\n`);
    this.send(res, { type: 'ready', connectionId: id });
    this.schedulePresence();
    return id;
  }

  remove(id: string): void {
    if (this.connections.delete(id)) this.schedulePresence();
  }

  get size(): number {
    return this.connections.size;
  }

  broadcast(message: StreamMessage): void {
    const frame = this.frame(message);
    this.writeAll(frame);
  }

  private send(res: Response, message: StreamMessage): void {
    res.write(this.frame(message));
  }

  private frame(message: StreamMessage): string {
    this.seq += 1;
    return `id: ${this.seq}\ndata: ${JSON.stringify(message)}\n\n`;
  }

  private writeAll(frame: string): void {
    for (const conn of this.connections.values()) {
      if (conn.res.writableLength > MAX_BUFFERED_BYTES) {
        conn.res.destroy();
        this.remove(conn.id);
        continue;
      }
      conn.res.write(frame);
    }
  }

  private schedulePresence(): void {
    if (this.presenceTimer) return;
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = undefined;
      this.broadcast({ type: 'presence', count: this.connections.size });
    }, 200);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.presenceTimer);
    clearTimeout(this.reconnectTimer);
    for (const conn of this.connections.values()) conn.res.end();
    this.connections.clear();
    const listener = this.listener;
    this.listener = undefined;
    if (listener) {
      listener.removeAllListeners();
      await listener.end().catch(() => undefined);
    }
  }
}

export const hub = new EventHub();

/**
 * Runs fn inside a transaction. Events passed to emit() are delivered to
 * connected clients only if the transaction commits.
 */
export async function withTransaction<T>(
  fn: (tx: pg.PoolClient, emit: (event: TaskEvent) => void) => Promise<T>,
): Promise<T> {
  const tx = await pool.connect();
  const events: TaskEvent[] = [];
  try {
    await tx.query('BEGIN');
    const result = await fn(tx, (event) => events.push(event));
    const mode = hub.mode;
    await hub.beforeCommit(tx, events);
    await tx.query('COMMIT');
    hub.afterCommit(events, mode);
    return result;
  } catch (err) {
    await tx.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    tx.release();
  }
}
