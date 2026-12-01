// Must be the first import: loads .env before configuration is read.
import './config/load-env.js';
import { loadEnv } from './config/env.js';
import { buildContainer } from './container.js';
import { createLogger, errorMessage } from './utils/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main() {
  const env = loadEnv();
  const logger = createLogger(env.logLevel, env.isProduction);
  const container = buildContainer(env, logger);

  await container.start();

  const server = container.app.listen(env.port, () => {
    logger.info(`API listening on http://localhost:${env.port}`, {
      env: env.nodeEnv,
      events: container.bus.mode,
      cors: env.http.corsOrigins.length ? env.http.corsOrigins : 'off',
      failureRate: env.chaos.failureRate,
    });
  });
  // Keep-alive must outlive typical load balancer idle timeouts.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received, shutting down`);
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    // Ending the SSE streams first lets server.close() finish.
    container.hub.stop();
    server.close(() => {
      container
        .stop()
        .catch((err) => logger.error('error during shutdown', { error: errorMessage(err) }))
        .finally(() => process.exit(0));
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Failed to start:', errorMessage(err));
  process.exit(1);
});
