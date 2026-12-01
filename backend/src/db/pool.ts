import pg from 'pg';
import type { Logger } from '../utils/logger.js';

// DOUBLE PRECISION (used for positions) as JS numbers.
pg.types.setTypeParser(pg.types.builtins.FLOAT8, (v) => Number(v));

/** Anything that can run a query: the pool itself or a client checked out for a transaction. */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
}

/**
 * TLS for hosted Postgres. Local and private-network hosts (e.g. Render's internal
 * "dpg-xxx-a") don't need it; public managed hosts (Neon, Supabase, Render external
 * URLs) do. Their certificates are not always in Node's store, hence rejectUnauthorized: false.
 */
export function sslOption(url: string, flag?: string): pg.ConnectionConfig['ssl'] {
  const f = flag?.toLowerCase();
  if (f === 'false' || f === '0' || f === 'off') return false;
  if (f === 'true' || f === '1' || f === 'on') return { rejectUnauthorized: false };
  if (url.includes('sslmode=disable')) return false;
  if (url.includes('sslmode=require')) return { rejectUnauthorized: false };
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  const isPrivate =
    !host.includes('.') || /^(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  return isPrivate ? false : { rejectUnauthorized: false };
}

export type PoolOptions = { url: string; ssl?: string; max: number; logger: Logger };

export function createPool({ url, ssl, max, logger }: PoolOptions): pg.Pool {
  const pool = new pg.Pool({
    connectionString: url,
    ssl: sslOption(url, ssl),
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  // An idle client losing its connection must not crash the process.
  pool.on('error', (err) => logger.warn('idle client error', { error: err.message }));
  return pool;
}
