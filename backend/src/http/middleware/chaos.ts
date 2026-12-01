import type { RequestHandler } from 'express';

export type ChaosOptions = {
  /** Share of requests (0..1) that fail with 503. */
  failureRate: number;
  /** Honour X-Simulate-Failure / X-Simulate-Latency request headers. */
  allowHeaders: boolean;
  random?: () => number;
};

const MAX_LATENCY_MS = 5_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Simulated failures, because the brief says "the API may occasionally fail". Lets
 * the frontend's rollback path be exercised on demand. Mounted after the health and
 * event-stream routes, so those are never affected.
 */
export function chaos({ failureRate, allowHeaders, random = Math.random }: ChaosOptions): RequestHandler {
  return async (req, res, next) => {
    if (allowHeaders) {
      const latency = Number(req.get('x-simulate-latency'));
      if (Number.isFinite(latency) && latency > 0) await sleep(Math.min(latency, MAX_LATENCY_MS));
      if (req.get('x-simulate-failure') === '1') {
        res.status(503).json({ error: 'Simulated server error (failure mode is on).' });
        return;
      }
    }
    if (failureRate > 0 && random() < failureRate) {
      res.status(503).json({ error: 'The server could not save this change. Try again.' });
      return;
    }
    next();
  };
}
