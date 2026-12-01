import type { ErrorRequestHandler, RequestHandler } from 'express';
import { HttpError } from '../../utils/http-error.js';
import { errorMessage, type Logger } from '../../utils/logger.js';

/** Unknown route under /api. */
export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'Not found' });
};

/**
 * Turns every error into a JSON `{ error, details? }` response. Express 5 forwards
 * rejected promises from async handlers here, so handlers just throw.
 */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    // body-parser errors
    const type = (err as { type?: string }).type;
    if (type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Request body is not valid JSON' });
      return;
    }
    if (type === 'entity.too.large') {
      res.status(413).json({ error: 'Request body is too large' });
      return;
    }
    // Postgres: check constraint violation / invalid text representation.
    const code = (err as { code?: string }).code;
    if (code === '23514' || code === '22P02') {
      res.status(400).json({ error: 'Invalid task data' });
      return;
    }
    logger.error('unexpected error', { method: req.method, path: req.originalUrl, error: errorMessage(err) });
    res.status(500).json({ error: 'Unexpected server error' });
  };
}
