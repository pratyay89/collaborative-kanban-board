import type { RequestHandler } from 'express';

const MAX_LENGTH = 64;

/**
 * Reads the caller's tab id from the X-Client-Id header (or ?clientId= for EventSource,
 * which can't set headers) into res.locals.clientId. Events carry it so a tab can tell
 * its own changes from other people's.
 */
export const clientId: RequestHandler = (req, res, next) => {
  const raw = req.get('x-client-id') ?? (typeof req.query.clientId === 'string' ? req.query.clientId : undefined);
  res.locals.clientId = raw && raw.length <= MAX_LENGTH ? raw : null;
  next();
};
