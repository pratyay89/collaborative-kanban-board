import type { Response } from 'express';
import type { StreamMessage } from './event.types.js';

/** Slow consumers past this many buffered bytes are dropped; they reconnect and resync. */
const MAX_BUFFERED_BYTES = 1_000_000;
const PRESENCE_DEBOUNCE_MS = 200;

type Connection = { id: string; res: Response; clientId: string | null };

export type SseHubOptions = { heartbeatMs: number };

/**
 * Keeps the open Server-Sent Events streams and writes frames to them.
 * Knows nothing about the database: the event bus decides what to broadcast.
 */
export class SseHub {
  private connections = new Map<string, Connection>();
  private seq = 0;
  private nextId = 1;
  private heartbeat?: NodeJS.Timeout;
  private presenceTimer?: NodeJS.Timeout;

  constructor(private readonly options: SseHubOptions) {}

  start(): void {
    // Comment frames keep proxies and load balancers from closing idle streams.
    this.heartbeat = setInterval(() => this.writeAll(': ping\n\n'), this.options.heartbeatMs);
    this.heartbeat.unref();
  }

  /** Registers a stream whose headers were already sent. Returns its connection id. */
  add(res: Response, clientId: string | null): string {
    const id = String(this.nextId++);
    this.connections.set(id, { id, res, clientId });
    res.write('retry: 2000\n\n');
    res.write(this.frame({ type: 'ready', connectionId: id }));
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
    this.writeAll(this.frame(message));
  }

  stop(): void {
    clearInterval(this.heartbeat);
    clearTimeout(this.presenceTimer);
    for (const conn of this.connections.values()) conn.res.end();
    this.connections.clear();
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
    }, PRESENCE_DEBOUNCE_MS);
  }
}
