import http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Integration tests against a real Postgres. Set TEST_DATABASE_URL to run them.
const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = TEST_DB ?? 'postgres://invalid';
process.env.SEED = 'false';
process.env.FAILURE_RATE = '0';
process.env.PG_LISTEN = process.env.PG_LISTEN ?? 'auto';

const { createApp } = await import('../src/app.js');
const { migrate, pool } = await import('../src/db.js');
const { hub } = await import('../src/events.js');

type Json = Record<string, any>;

describe.skipIf(!TEST_DB)('API', () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    await migrate();
    await hub.start();
    server = http.createServer(createApp());
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await hub.stop();
    await new Promise((r) => server.close(r));
    await pool.end();
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM tasks');
  });

  const create = (body: Json, clientId = 'tester') =>
    request(base).post('/api/tasks').set('x-client-id', clientId).send(body);

  it('creates, reads, updates and deletes a task', async () => {
    const created = await create({ title: 'Ship it', priority: 'high', status: 'todo', assignee: 'Meera' });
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
    const first = await create({ id, title: 'Once' });
    const second = await create({ id, title: 'Once' });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM tasks');
    expect(rows[0].n).toBe(1);
  });

  it('validates input', async () => {
    expect((await create({ title: '   ' })).status).toBe(400);
    expect((await create({ title: 'ok', priority: 'urgent' })).status).toBe(400);
    expect((await create({ title: 'ok', status: 'archived' })).status).toBe(400);
    const t = await create({ title: 'ok' });
    expect((await request(base).patch(`/api/tasks/${t.body.id}`).send({})).status).toBe(400);
    expect((await request(base).patch(`/api/tasks/${t.body.id}`).send({ position: 'top' })).status).toBe(400);
  });

  it('appends to the end of the column when no position is given', async () => {
    const a = await create({ title: 'a', status: 'todo' });
    const b = await create({ title: 'b', status: 'todo' });
    expect(b.body.position).toBeGreaterThan(a.body.position);
    const moved = await request(base).patch(`/api/tasks/${a.body.id}`).send({ status: 'done' });
    expect(moved.body.status).toBe('done');
  });

  it('renumbers a column when positions get too close', async () => {
    const a = await create({ title: 'a', status: 'todo', position: 1 });
    const b = await create({ title: 'b', status: 'todo', position: 1 + 1e-9 });
    const board = await request(base).get('/api/board');
    const titles = board.body.columns[1].tasks.map((t: Json) => t.title);
    const positions = board.body.columns[1].tasks.map((t: Json) => t.position);
    expect(titles).toEqual(['a', 'b']);
    expect(positions[1] - positions[0]).toBeGreaterThanOrEqual(1024);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
  });

  it('can simulate failures', async () => {
    const res = await request(base).post('/api/tasks').set('x-simulate-failure', '1').send({ title: 'x' });
    expect(res.status).toBe(503);
  });

  it('streams events to other clients', async () => {
    const received: Json[] = [];
    const req = http.get(`${base}/api/events?clientId=watcher`);
    const ready = new Promise<void>((resolve) => {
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
    await ready;
    const t = await create({ title: 'Live' }, 'writer');
    await request(base).patch(`/api/tasks/${t.body.id}`).set('x-client-id', 'writer').send({ priority: 'low' });
    await request(base).delete(`/api/tasks/${t.body.id}`).set('x-client-id', 'writer');
    await new Promise((r) => setTimeout(r, 300));
    req.destroy();
    const events = received.filter((m) => m.type.startsWith('task.'));
    expect(events.map((e) => e.type)).toEqual(['task.created', 'task.updated', 'task.deleted']);
    expect(events.every((e) => e.clientId === 'writer')).toBe(true);
    expect(events[1].task.version).toBe(2);
  });
});
