import { z } from 'zod';

const TRUE = new Set(['1', 'true', 'yes', 'on']);
const FALSE = new Set(['0', 'false', 'no', 'off']);

/** Treat unset and empty variables the same way, so `FOO=` falls back to the default. */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const boolean = (fallback: boolean) =>
  z.preprocess(
    blankToUndefined,
    z
      .string()
      .optional()
      .refine((v) => v === undefined || TRUE.has(v.toLowerCase()) || FALSE.has(v.toLowerCase()), 'Expected a boolean')
      .transform((v) => (v === undefined ? fallback : TRUE.has(v.toLowerCase()))),
  );

const number = (fallback: number, schema = z.number()) =>
  z.preprocess(blankToUndefined, z.coerce.number().pipe(schema).default(fallback));

const text = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema);

const schema = z.object({
  NODE_ENV: text(z.enum(['development', 'production', 'test']).default('development')),
  PORT: number(4000, z.number().int().min(0).max(65535)),
  LOG_LEVEL: text(z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info')),

  DATABASE_URL: text(z.string().default('postgres://postgres:postgres@localhost:5432/kanban')),
  DATABASE_LISTEN_URL: text(z.string().optional()),
  DATABASE_SSL: text(z.string().optional()),
  DATABASE_POOL_MAX: number(10, z.number().int().min(1).max(100)),
  AUTO_MIGRATE: boolean(true),
  SEED: boolean(true),

  PG_LISTEN: text(z.enum(['auto', 'on', 'off']).default('auto')),
  SSE_HEARTBEAT_MS: number(20_000, z.number().int().min(1_000)),

  CORS_ORIGIN: text(z.string().default('')),
  RATE_LIMIT_PER_MINUTE: number(600, z.number().int().min(0)),

  STATS_TIMEZONE: text(
    z
      .string()
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Expected an IANA time zone such as Asia/Kolkata')
      .default('Asia/Kolkata'),
  ),

  FAILURE_RATE: number(0, z.number().min(0).max(1)),
  ALLOW_CHAOS: boolean(true),
});

export type Env = {
  nodeEnv: 'development' | 'production' | 'test';
  isProduction: boolean;
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  db: {
    url: string;
    listenUrl: string;
    ssl: string | undefined;
    poolMax: number;
    autoMigrate: boolean;
    seed: boolean;
  };
  events: { pgListen: 'auto' | 'on' | 'off'; heartbeatMs: number };
  http: { corsOrigins: string[]; rateLimitPerMinute: number };
  chaos: { failureRate: number; allowHeaders: boolean };
  /** Time zone that decides when "today" starts for the visitor counter. */
  statsTimeZone: string;
};

/** Parses and validates configuration. Throws one readable error listing every bad variable. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const e = result.data;
  return {
    nodeEnv: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    db: {
      url: e.DATABASE_URL,
      listenUrl: e.DATABASE_LISTEN_URL ?? e.DATABASE_URL,
      ssl: e.DATABASE_SSL,
      poolMax: e.DATABASE_POOL_MAX,
      autoMigrate: e.AUTO_MIGRATE,
      seed: e.SEED,
    },
    events: { pgListen: e.PG_LISTEN, heartbeatMs: e.SSE_HEARTBEAT_MS },
    http: {
      corsOrigins: e.CORS_ORIGIN.split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean),
      rateLimitPerMinute: e.RATE_LIMIT_PER_MINUTE,
    },
    chaos: { failureRate: e.FAILURE_RATE, allowHeaders: e.ALLOW_CHAOS },
    statsTimeZone: e.STATS_TIMEZONE,
  };
}
