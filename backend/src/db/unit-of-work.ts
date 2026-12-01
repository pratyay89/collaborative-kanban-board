import type pg from 'pg';
import type { Queryable } from './pool.js';

/**
 * Hooks into the commit of a transaction. The event bus implements this so events
 * are only delivered when the write that produced them actually commits.
 */
export interface CommitHooks<E> {
  /** Runs inside the transaction, right before COMMIT. Returns a token passed to afterCommit. */
  beforeCommit(tx: Queryable, events: E[]): Promise<unknown>;
  /** Runs after COMMIT succeeded. */
  afterCommit(events: E[], token: unknown): void;
}

export type UnitOfWork<E> = { tx: Queryable; emit: (event: E) => void };
export type TransactionRunner<E> = <T>(fn: (uow: UnitOfWork<E>) => Promise<T>) => Promise<T>;

/** Builds a function that runs `fn` in a transaction and publishes the events it emitted on commit. */
export function createTransactionRunner<E>(pool: pg.Pool, hooks: CommitHooks<E>): TransactionRunner<E> {
  return async (fn) => {
    const client = await pool.connect();
    const events: E[] = [];
    try {
      await client.query('BEGIN');
      const result = await fn({ tx: client, emit: (event) => events.push(event) });
      const token = await hooks.beforeCommit(client, events);
      await client.query('COMMIT');
      hooks.afterCommit(events, token);
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  };
}
