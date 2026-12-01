/**
 * Database commands:  npm run db:migrate | db:seed | db:reset
 */
import '../config/load-env.js';
import { loadEnv } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { resetDatabase, runMigrations } from './migrate.js';
import { createPool } from './pool.js';
import { seedIfEmpty } from './seed.js';

const command = process.argv[2];
const env = loadEnv();
const logger = createLogger(env.logLevel === 'silent' ? 'info' : env.logLevel, false, 'db');
const pool = createPool({ url: env.db.url, ssl: env.db.ssl, max: 2, logger });

try {
  switch (command) {
    case 'migrate': {
      const applied = await runMigrations(pool, logger);
      logger.info(applied.length ? `applied ${applied.length} migration(s)` : 'nothing to migrate');
      break;
    }
    case 'seed':
      await runMigrations(pool, logger);
      if ((await seedIfEmpty(pool, logger)) === 0) logger.info('board is not empty; skipped seeding');
      break;
    case 'reset':
      if (env.isProduction) throw new Error('Refusing to reset the database when NODE_ENV=production');
      await resetDatabase(pool);
      await runMigrations(pool, logger);
      await seedIfEmpty(pool, logger);
      logger.info('database reset');
      break;
    default:
      logger.error('usage: tsx src/db/cli.ts <migrate|seed|reset>');
      process.exitCode = 1;
  }
} catch (err) {
  logger.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  await pool.end();
}
