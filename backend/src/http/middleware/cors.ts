import type { RequestHandler } from 'express';

const ALLOWED_HEADERS = 'Content-Type, Accept, X-Client-Id, X-Simulate-Failure, X-Simulate-Latency';
const ALLOWED_METHODS = 'GET, POST, PATCH, DELETE, OPTIONS';

/**
 * CORS for the separately deployed frontend. `origins` is an allow-list of exact
 * origins (e.g. https://kanban.vercel.app) or ["*"]. Requests from other origins get
 * no CORS headers, so the browser blocks them.
 */
export function cors(origins: string[]): RequestHandler {
  const any = origins.includes('*');
  const allowed = new Set(origins);
  return (req, res, next) => {
    const origin = req.get('origin');
    if (!origin || !(any || allowed.has(origin))) return next();

    res.set('Access-Control-Allow-Origin', any ? '*' : origin);
    res.vary('Origin');
    if (req.method === 'OPTIONS') {
      res.set({
        'Access-Control-Allow-Methods': ALLOWED_METHODS,
        'Access-Control-Allow-Headers': ALLOWED_HEADERS,
        'Access-Control-Max-Age': '86400',
      });
      res.status(204).end();
      return;
    }
    next();
  };
}
