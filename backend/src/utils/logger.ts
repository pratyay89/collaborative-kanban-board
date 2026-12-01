type Level = 'debug' | 'info' | 'warn' | 'error' | 'silent';
const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export type Logger = {
  debug: (msg: string, meta?: Record<string, unknown>) => void;
  info: (msg: string, meta?: Record<string, unknown>) => void;
  warn: (msg: string, meta?: Record<string, unknown>) => void;
  error: (msg: string, meta?: Record<string, unknown>) => void;
  child: (scope: string) => Logger;
};

/**
 * Tiny structured logger. Human-readable lines in development, one JSON object per
 * line in production (what Render, Railway and most log drains expect).
 */
export function createLogger(level: Level = 'info', json = false, scope?: string): Logger {
  const min = RANK[level];
  const write = (lvl: Exclude<Level, 'silent'>, msg: string, meta?: Record<string, unknown>) => {
    if (RANK[lvl] < min) return;
    const out = lvl === 'error' || lvl === 'warn' ? console.error : console.log;
    if (json) {
      out(JSON.stringify({ time: new Date().toISOString(), level: lvl, scope, msg, ...meta }));
    } else {
      const tag = scope ? `[${scope}] ` : '';
      const extra = meta && Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
      out(`${lvl.toUpperCase().padEnd(5)} ${tag}${msg}${extra}`);
    }
  };
  return {
    debug: (m, meta) => write('debug', m, meta),
    info: (m, meta) => write('info', m, meta),
    warn: (m, meta) => write('warn', m, meta),
    error: (m, meta) => write('error', m, meta),
    child: (s) => createLogger(level, json, scope ? `${scope}:${s}` : s),
  };
}

export const silentLogger = createLogger('silent');

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
