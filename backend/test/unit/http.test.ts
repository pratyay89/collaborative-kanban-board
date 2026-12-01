import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { testDeps } from '../helpers/memory-services.js';

describe('HTTP layer (in-memory services)', () => {
  it('returns the board with the four columns in order', async () => {
    const app = createApp(testDeps());
    const res = await request(app).get('/api/board');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.columns.map((c: { id: string }) => c.id)).toEqual(['backlog', 'todo', 'in_progress', 'done']);
  });

  it('creates a task with defaults and trimmed fields, passing the client id', async () => {
    const deps = testDeps();
    const res = await request(createApp(deps))
      .post('/api/tasks')
      .set('X-Client-Id', 'tab-1')
      .send({ title: '  Write tests  ', assignee: ' Manab ' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: 'Write tests', assignee: 'Manab', priority: 'medium', status: 'backlog' });
    expect(deps.calls).toEqual([{ op: 'create', clientId: 'tab-1' }]);
  });

  it('answers 200 for a repeated create with the same id', async () => {
    const app = createApp(testDeps());
    const id = randomUUID();
    expect((await request(app).post('/api/tasks').send({ id, title: 'x' })).status).toBe(201);
    expect((await request(app).post('/api/tasks').send({ id, title: 'x' })).status).toBe(200);
  });

  it('rejects invalid input with a readable message', async () => {
    const app = createApp(testDeps());
    const blank = await request(app).post('/api/tasks').send({ title: '   ' });
    expect(blank.status).toBe(400);
    expect(blank.body.error).toBe('Title is required');
    expect((await request(app).post('/api/tasks').send({ title: 'ok', priority: 'urgent' })).status).toBe(400);
    expect((await request(app).post('/api/tasks').send({ title: 'ok', status: 'archived' })).status).toBe(400);
    expect((await request(app).post('/api/tasks').send({ title: 'ok', id: 'not-a-uuid' })).status).toBe(400);
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(createApp(testDeps()))
      .post('/api/tasks')
      .set('Content-Type', 'application/json')
      .send('{"title":');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/JSON/);
  });

  it('updates and deletes, with 404 for missing or malformed ids', async () => {
    const app = createApp(testDeps());
    const { body: task } = await request(app).post('/api/tasks').send({ title: 'a' });

    const patched = await request(app).patch(`/api/tasks/${task.id}`).send({ status: 'done', position: 5 });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ status: 'done', position: 5, version: 2 });

    expect((await request(app).patch(`/api/tasks/${task.id}`).send({})).status).toBe(400);
    expect((await request(app).patch(`/api/tasks/${task.id}`).send({ position: 'top' })).status).toBe(400);

    expect((await request(app).delete(`/api/tasks/${task.id}`)).status).toBe(204);
    expect((await request(app).delete(`/api/tasks/${task.id}`)).status).toBe(404);
    expect((await request(app).patch('/api/tasks/not-a-uuid').send({ title: 'x' })).status).toBe(404);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await request(createApp(testDeps())).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  it('simulates failures on request, but never for health', async () => {
    const app = createApp(testDeps());
    expect((await request(app).post('/api/tasks').set('X-Simulate-Failure', '1').send({ title: 'x' })).status).toBe(503);
    expect((await request(app).get('/api/health').set('X-Simulate-Failure', '1')).status).toBe(200);
  });

  it('fails a share of requests when FAILURE_RATE is set', async () => {
    const app = createApp(testDeps({ chaos: { failureRate: 1, allowHeaders: false } }));
    expect((await request(app).get('/api/board')).status).toBe(503);
  });

  it('reports database health', async () => {
    const down = testDeps({
      health: { pingDatabase: () => Promise.reject(new Error('down')), eventMode: () => 'local', viewers: () => 0 },
    });
    expect((await request(createApp(down)).get('/api/health')).status).toBe(503);
    const up = await request(createApp(testDeps())).get('/api/health');
    expect(up.body).toMatchObject({ ok: true, database: 'up' });
  });

  it('records visits and reports visitor stats, never failing on purpose', async () => {
    const app = createApp(testDeps({ chaos: { failureRate: 1, allowHeaders: true } }));
    const a = randomUUID();
    const first = await request(app).post('/api/visits').send({ visitorId: a });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ totalVisitors: 1, todayVisitors: 1, online: 0 });
    await request(app).post('/api/visits').send({ visitorId: a });
    await request(app).post('/api/visits').set('X-Simulate-Failure', '1').send({ visitorId: randomUUID() });
    const stats = await request(app).get('/api/stats');
    expect(stats.status).toBe(200);
    expect(stats.body).toMatchObject({ totalVisitors: 2 });
    expect((await request(app).post('/api/visits').send({ visitorId: 'nope' })).status).toBe(400);
  });

  it('allows the configured origin via CORS, including preflight', async () => {
    const app = createApp(testDeps());
    const pre = await request(app)
      .options('/api/tasks/123')
      .set('Origin', 'https://kanban.example.com')
      .set('Access-Control-Request-Method', 'PATCH');
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe('https://kanban.example.com');
    expect(pre.headers['access-control-allow-headers']).toContain('X-Client-Id');

    const other = await request(app).get('/api/board').set('Origin', 'https://evil.example.com');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });
});
