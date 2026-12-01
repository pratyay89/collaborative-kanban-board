import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { sslOption } from '../../src/db/pool.js';
import { SseHub } from '../../src/events/sse-hub.js';
import { needsRebalance } from '../../src/modules/tasks/task.position.js';
import { createTaskSchema, updateTaskSchema } from '../../src/modules/tasks/task.schema.js';

describe('loadEnv', () => {
  it('applies defaults, treating empty values as unset', () => {
    const env = loadEnv({ PORT: '', FAILURE_RATE: '' });
    expect(env.port).toBe(4000);
    expect(env.chaos.failureRate).toBe(0);
    expect(env.db.seed).toBe(true);
    expect(env.http.corsOrigins).toEqual([]);
  });

  it('parses lists, booleans and numbers', () => {
    const env = loadEnv({
      PORT: '8080',
      CORS_ORIGIN: 'https://a.app/, https://b.app',
      SEED: 'off',
      FAILURE_RATE: '0.05',
      NODE_ENV: 'production',
    });
    expect(env.port).toBe(8080);
    expect(env.http.corsOrigins).toEqual(['https://a.app', 'https://b.app']);
    expect(env.db.seed).toBe(false);
    expect(env.chaos.failureRate).toBe(0.05);
    expect(env.isProduction).toBe(true);
  });

  it('lists every invalid variable', () => {
    const run = () => loadEnv({ PORT: 'abc', FAILURE_RATE: '2', PG_LISTEN: 'maybe' });
    expect(run).toThrow(/PORT/);
    expect(run).toThrow(/FAILURE_RATE/);
    expect(run).toThrow(/PG_LISTEN/);
  });
});

describe('task schemas', () => {
  it('fills defaults on create', () => {
    expect(createTaskSchema.parse({ title: 'x' })).toEqual({
      title: 'x',
      description: '',
      priority: 'medium',
      assignee: '',
      status: 'backlog',
    });
  });

  it('requires at least one field on update and rejects non-finite positions', () => {
    expect(updateTaskSchema.safeParse({}).success).toBe(false);
    expect(updateTaskSchema.safeParse({ position: Infinity }).success).toBe(false);
    expect(updateTaskSchema.safeParse({ position: 1.5 }).success).toBe(true);
  });
});

describe('needsRebalance', () => {
  it('is false when there is room on both sides', () => {
    expect(needsRebalance(1536, 1024, 2048)).toBe(false);
    expect(needsRebalance(1024, null, null)).toBe(false);
  });

  it('is true when a neighbour is too close or the position is huge', () => {
    expect(needsRebalance(1 + 1e-9, 1, null)).toBe(true);
    expect(needsRebalance(1, null, 1 + 1e-9)).toBe(true);
    expect(needsRebalance(2e12, null, null)).toBe(true);
  });
});

describe('sslOption', () => {
  it('skips TLS for local and private hosts and enables it for public ones', () => {
    expect(sslOption('postgres://u:p@localhost:5432/db')).toBe(false);
    expect(sslOption('postgres://u:p@dpg-abc123-a/db')).toBe(false);
    expect(sslOption('postgres://u:p@ep-x.neon.tech/db')).toEqual({ rejectUnauthorized: false });
    expect(sslOption('postgres://u:p@ep-x.neon.tech/db', 'false')).toBe(false);
  });
});

describe('SseHub', () => {
  function fakeResponse() {
    const frames: string[] = [];
    const res = { write: vi.fn((s: string) => frames.push(s)), end: vi.fn(), destroy: vi.fn(), writableLength: 0 };
    return { res: res as unknown as Response, frames };
  }
  const parse = (frames: string[]) =>
    frames
      .flatMap((f) => f.split('\n'))
      .filter((l) => l.startsWith('data: '))
      .map((l) => JSON.parse(l.slice(6)));

  it('sends ready on connect, broadcasts to all streams and reports presence', async () => {
    vi.useFakeTimers();
    const hub = new SseHub({ heartbeatMs: 60_000 });
    const a = fakeResponse();
    const b = fakeResponse();
    hub.add(a.res, 'tab-a');
    hub.add(b.res, 'tab-b');
    expect(parse(a.frames)[0]).toEqual({ type: 'ready', connectionId: '1' });

    hub.broadcast({ type: 'resync' });
    expect(parse(b.frames).map((m) => m.type)).toEqual(['ready', 'resync']);

    vi.advanceTimersByTime(250);
    expect(parse(a.frames).at(-1)).toEqual({ type: 'presence', count: 2 });
    hub.stop();
    expect(hub.size).toBe(0);
    vi.useRealTimers();
  });

  it('drops a stream that stops reading', () => {
    const hub = new SseHub({ heartbeatMs: 60_000 });
    const slow = fakeResponse();
    hub.add(slow.res, null);
    (slow.res as unknown as { writableLength: number }).writableLength = 2_000_000;
    hub.broadcast({ type: 'resync' });
    expect(slow.res.destroy).toHaveBeenCalled();
    expect(hub.size).toBe(0);
    hub.stop();
  });
});
