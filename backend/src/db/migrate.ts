import type pg from 'pg';
import type { Logger } from '../utils/logger.js';
import { migrations as allMigrations, type Migration } from './migrations/index.js';

const LOCK_ID = 424242;

/**
 * Applies pending migrations, each in its own transaction. An advisory lock makes
 * this safe when several instances boot at the same time.
 */
export async function runMigrations(pool: pg.Pool, logger: Logger, migrations: Migration[] = allMigrations) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id         text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query<{ id: string }>('SELECT id FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.id));
    const pending = migrations.filter((m) => !applied.has(m.id));
    for (const m of pending) {
      await client.query('BEGIN');
      try {
        await client.query(m.up);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [m.id]);
        await client.query('COMMIT');
        logger.info('applied migration', { id: m.id });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      }
    }
    if (pending.length === 0) logger.debug('schema is up to date');
    return pending.map((m) => m.id);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    client.release();
  }
}

/** Drops everything this app owns. Development and tests only. */
export async function resetDatabase(pool: pg.Pool) {
  await pool.query('DROP TABLE IF EXISTS tasks; DROP TABLE IF EXISTS schema_migrations;');
}
