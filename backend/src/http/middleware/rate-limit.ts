import type { RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';

/** Per-IP limit on API calls. 0 disables it. */
export function apiRateLimit(perMinute: number): RequestHandler {
  if (perMinute <= 0) return (_req, _res, next) => next();
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Slow down and try again in a minute.' },
  });
}
