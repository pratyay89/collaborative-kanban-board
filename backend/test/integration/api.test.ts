import http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { buildContainer, type Container } from '../../src/container.js';
import { resetDatabase } from '../../src/db/migrate.js';
import { silentLogger } from '../../src/utils/logger.js';

// Runs against a real Postgres. Set TEST_DATABASE_URL to enable (the database is wiped).
const TEST_DB = process.env.TEST_DATABASE_URL;

type Json = Record<string, any>;

describe.skipIf(!TEST_DB)('API + Postgres', () => {
  let container: Container;
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    const env = loadEnv({
      DATABASE_URL: TEST_DB,
      SEED: 'false',
      FAILURE_RATE: '0',
      RATE_LIMIT_PER_MINUTE: '0',
      PG_LISTEN: process.env.PG_LISTEN ?? 'auto',
      DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '5',
    });
    container = buildContainer(env, silentLogger);
    await resetDatabase(container.pool);
    await container.start();
    server = http.createServer(container.app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    container.hub.stop();
    await new Promise((r) => server.close(r));
    await container.stop();
  });

  beforeEach(async () => {
    await container.pool.query('DELETE FROM tasks');
  });

  const create = (body: Json, clientId = 'tester') =>
    request(base).post('/api/tasks').set('x-client-id', clientId).send(body);

  it('creates, reads, updates and deletes a task', async () => {
    const created = await create({ title: 'Ship it', priority: 'high', status: 'todo', assignee: 'Manab' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ title: 'Ship it', priority: 'high', status: 'todo', version: 1 });

    const board = await request(base).get('/api/board');
    expect(board.body.columns.map((c: Json) => c.id)).toEqual(['backlog', 'todo', 'in_progress', 'done']);
    expect(board.body.columns[1].tasks).toHaveLength(1);

    const patched = await request(base)
      .patch(`/api/tasks/${created.body.id}`)
      .send({ status: 'done', position: 10, description: 'Done!' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ status: 'done', position: 10, description: 'Done!', version: 2 });

    expect((await request(base).delete(`/api/tasks/${created.body.id}`)).status).toBe(204);
    expect((await request(base).delete(`/api/tasks/${created.body.id}`)).status).toBe(404);
    expect((await request(base).patch(`/api/tasks/${created.body.id}`).send({ title: 'x' })).status).toBe(404);
  });

  it('treats a repeated create with the same id as idempotent', async () => {
    const id = randomUUID();
    expect((await create({ id, title: 'Once' })).status).toBe(201);
    expect((await create({ id, title: 'Once' })).status).toBe(200);
    const { rows } = await container.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM tasks');
    expect(rows[0]?.n).toBe(1);
  });

  it('appends to the end of the column when no position is given', async () => {
    const a = await create({ title: 'a', status: 'todo' });
    const b = await create({ title: 'b', status: 'todo' });
    expect(b.body.position).toBeGreaterThan(a.body.position);
    const c = await create({ title: 'c', status: 'done' });
    const moved = await request(base).patch(`/api/tasks/${a.body.id}`).send({ status: 'done' });
    expect(moved.body.status).toBe('done');
    expect(moved.body.position).toBeGreaterThan(c.body.position);
  });

  it('renumbers a column when positions get too close', async () => {
    await create({ title: 'a', status: 'todo', position: 1 });
    await create({ title: 'b', status: 'todo', position: 1 + 1e-9 });
    const board = await request(base).get('/api/board');
    const tasks = board.body.columns[1].tasks as Json[];
    expect(tasks.map((t) => t.title)).toEqual(['a', 'b']);
    expect(tasks[1]!.position - tasks[0]!.position).toBeGreaterThanOrEqual(1024);
  });

  it('streams created, updated and deleted events with versions and client ids', async () => {
    const received: Json[] = [];
    const req = http.get(`${base}/api/events?clientId=watcher`);
    await new Promise<void>((resolve) => {
      req.on('response', (res) => {
        let buf = '';
        res.on('data', (chunk) => {
          buf += chunk.toString();
          let idx;
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            const frame = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const data = frame
              .split('\n')
              .filter((l) => l.startsWith('data: '))
              .map((l) => l.slice(6))
              .join('');
            if (!data) continue;
            const msg = JSON.parse(data);
            received.push(msg);
            if (msg.type === 'ready') resolve();
          }
        });
      });
    });

    const t = await create({ title: 'Live' }, 'writer');
    await request(base).patch(`/api/tasks/${t.body.id}`).set('x-client-id', 'writer').send({ priority: 'low' });
    await request(base).delete(`/api/tasks/${t.body.id}`).set('x-client-id', 'writer');
    await new Promise((r) => setTimeout(r, 400));
    req.destroy();

    const events = received.filter((m) => m.type.startsWith('task.'));
    expect(events.map((e) => e.type)).toEqual(['task.created', 'task.updated', 'task.deleted']);
    expect(events.every((e) => e.clientId === 'writer')).toBe(true);
    expect(events[1]!.task.version).toBe(2);
    expect(events[2]!.version).toBe(3);
  });

  it('counts distinct visitors, total and today, and pushes changes to viewers', async () => {
    await container.pool.query('DELETE FROM visitors');
    const received: Json[] = [];
    const req = http.get(`${base}/api/events`);
    req.on('response', (res) => res.on('data', (c) => {
      for (const line of c.toString().split('\n')) if (line.startsWith('data: ')) received.push(JSON.parse(line.slice(6)));
    }));
    await new Promise((r) => setTimeout(r, 200));

    const a = randomUUID();
    const b = randomUUID();
    expect((await request(base).post('/api/visits').send({ visitorId: a })).body).toMatchObject({ totalVisitors: 1, todayVisitors: 1 });
    expect((await request(base).post('/api/visits').send({ visitorId: a })).body).toMatchObject({ totalVisitors: 1, todayVisitors: 1 });
    // A visitor last seen yesterday counts again for "today" but not for "total".
    await container.pool.query(`UPDATE visitors SET last_seen = now() - interval '2 days' WHERE id = $1`, [a]);
    await request(base).post('/api/visits').send({ visitorId: b });
    const before = await request(base).get('/api/stats');
    expect(before.body).toMatchObject({ totalVisitors: 2, todayVisitors: 1 });
    const back = await request(base).post('/api/visits').send({ visitorId: a });
    expect(back.body).toMatchObject({ totalVisitors: 2, todayVisitors: 2 });

    await new Promise((r) => setTimeout(r, 200));
    req.destroy();
    const stats = received.filter((m) => m.type === 'stats');
    // New a, new b, a back today: three changes; the repeat visit by a changed nothing.
    expect(stats.map((s) => `${s.totalVisitors}/${s.todayVisitors}`)).toEqual(['1/1', '2/1', '2/2']);
  });

  it('leaves the board unchanged when a write is rejected', async () => {
    const before = await request(base).get('/api/board');
    const bad = await create({ title: 'x'.repeat(201) });
    expect(bad.status).toBe(400);
    const after = await request(base).get('/api/board');
    expect(after.body).toEqual(before.body);
  });
});
