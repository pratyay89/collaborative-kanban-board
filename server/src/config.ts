function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

export const config = {
  port: num('PORT', 4000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/kanban',
  /** Enable TLS for hosted Postgres (Render, Neon, Supabase...). Auto-detected from the URL when unset. */
  databaseSsl: process.env.DATABASE_SSL,
  /** Probability (0..1) that a non-SSE API request fails with 503, to exercise client error handling. */
  failureRate: Math.min(Math.max(num('FAILURE_RATE', 0), 0), 1),
  /** Allow clients to force failures/latency with x-simulate-* headers (demo "chaos" toggle). */
  allowChaos: bool('ALLOW_CHAOS', true),
  /** Seed demo tasks when the board is empty. */
  seed: bool('SEED', true),
  /** Use Postgres LISTEN/NOTIFY to fan events out across instances: "auto" | "on" | "off". */
  pgListen: (process.env.PG_LISTEN ?? 'auto').toLowerCase(),
  heartbeatMs: num('SSE_HEARTBEAT_MS', 20_000),
  staticDir: process.env.STATIC_DIR,
  /** Origins allowed to call the API cross-origin (separately deployed frontend). Comma list, or "*". */
  corsOrigins: (process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  isProduction: process.env.NODE_ENV === 'production',
};
