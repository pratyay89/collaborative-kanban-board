import type { RequestHandler } from 'express';
import type { Logger } from '../../utils/logger.js';

/** One log line per request, with status and duration. The long-lived event stream is skipped. */
export function requestLogger(logger: Logger): RequestHandler {
  return (req, res, next) => {
    if (req.path === '/api/events') return next();
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      const meta = { status: res.statusCode, ms: Math.round(ms * 10) / 10 };
      const line = `${req.method} ${req.originalUrl}`;
      if (res.statusCode >= 500) logger.warn(line, meta);
      else if (req.path === '/api/health') logger.debug(line, meta);
      else logger.info(line, meta);
    });
    next();
  };
}
