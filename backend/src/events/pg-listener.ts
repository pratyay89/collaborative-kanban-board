import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { sslOption } from '../db/pool.js';
import { errorMessage, type Logger } from '../utils/logger.js';

export type PgListenerOptions = {
  url: string;
  ssl?: string;
  channel: string;
  /** Fail startup if LISTEN is unavailable (PG_LISTEN=on) instead of falling back. */
  required: boolean;
  logger: Logger;
  reconnectMs?: number;
  /** Sends a NOTIFY from a different connection (e.g. via the pool); used to verify delivery. */
  probe?: (channel: string, payload: string) => Promise<void>;
  probeTimeoutMs?: number;
};

/** `type` of the probe payload. Listeners on every instance receive it and must ignore it. */
export const PROBE_TYPE = 'listen.probe';

export type PgListenerHandlers = {
  onNotification: (payload: string) => void;
  /** Called after the connection came back; notifications sent meanwhile were lost. */
  onReconnect: () => void;
};

/**
 * A dedicated connection that LISTENs on one channel, with automatic reconnect.
 * LISTEN needs a session-level connection, so it can't come from the shared pool
 * (and won't work through a transaction-mode pooler such as PgBouncer).
 */
export class PgListener {
  private client?: pg.Client;
  private reconnectTimer?: NodeJS.Timeout;
  private stopped = false;
  private handlers?: PgListenerHandlers;

  constructor(private readonly options: PgListenerOptions) {}

  get connected(): boolean {
    return this.client !== undefined;
  }

  async start(handlers: PgListenerHandlers): Promise<void> {
    this.handlers = handlers;
    await this.connect(true);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    const client = this.client;
    this.client = undefined;
    if (client) {
      client.removeAllListeners();
      await client.end().catch(() => undefined);
    }
  }

  private async connect(initial: boolean): Promise<void> {
    const { url, ssl, channel, logger } = this.options;
    const client = new pg.Client({ connectionString: url, ssl: sslOption(url, ssl) });
    try {
      await client.connect();
      await client.query(`LISTEN ${channel}`);
    } catch (err) {
      await client.end().catch(() => undefined);
      if (initial && this.options.required) throw err;
      logger.warn('LISTEN unavailable; using in-process fan-out', { error: errorMessage(err) });
      // At startup this usually means LISTEN isn't supported here (e.g. a pooler), so don't retry.
      if (!initial) this.scheduleReconnect();
      return;
    }

    // Some setups accept LISTEN but never deliver notifications (transaction poolers,
    // embedded Postgres). Prove delivery works before relying on it.
    if (this.options.probe && !(await this.verifyDelivery(client))) {
      await client.end().catch(() => undefined);
      const message = 'NOTIFY is not delivered on this connection';
      if (initial && this.options.required) throw new Error(message);
      logger.warn(`${message}; using in-process fan-out`);
      return;
    }

    client.on('notification', (msg) => {
      if (msg.channel === channel && msg.payload) this.handlers?.onNotification(msg.payload);
    });
    const onDown = (err?: Error) => {
      if (this.client !== client) return;
      logger.warn('LISTEN connection lost', { error: err?.message });
      this.client = undefined;
      client.removeAllListeners();
      client.end().catch(() => undefined);
      this.scheduleReconnect();
    };
    client.on('error', onDown);
    client.on('end', () => onDown());

    this.client = client;
    logger.info('listening for events with Postgres LISTEN/NOTIFY', { channel });
    if (!initial) this.handlers?.onReconnect();
  }

  /** Sends a probe NOTIFY from another connection and waits for it to arrive here. */
  private verifyDelivery(client: pg.Client): Promise<boolean> {
    const { channel, probe, probeTimeoutMs = 2_000 } = this.options;
    const payload = JSON.stringify({ type: PROBE_TYPE, token: randomUUID() });
    return new Promise<boolean>((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(timer);
        client.off('notification', onNotification);
        resolve(ok);
      };
      const onNotification = (msg: pg.Notification) => {
        if (msg.channel === channel && msg.payload === payload) done(true);
      };
      const timer = setTimeout(() => done(false), probeTimeoutMs);
      client.on('notification', onNotification);
      probe!(channel, payload).catch(() => done(false));
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect(false);
    }, this.options.reconnectMs ?? 3_000);
    this.reconnectTimer.unref();
  }
}
