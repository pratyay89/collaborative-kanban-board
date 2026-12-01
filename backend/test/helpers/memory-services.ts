import { randomUUID } from 'node:crypto';
import { SseHub } from '../../src/events/sse-hub.js';
import type { AppDeps } from '../../src/app.js';
import type { BoardService } from '../../src/modules/board/board.service.js';
import { COLUMNS, POSITION_STEP } from '../../src/modules/tasks/task.constants.js';
import { TASK_GONE, type TaskService } from '../../src/modules/tasks/task.service.js';
import type { Task } from '../../src/modules/tasks/task.types.js';
import type { VisitorService } from '../../src/modules/visitors/visitor.service.js';
import { HttpError } from '../../src/utils/http-error.js';
import { silentLogger } from '../../src/utils/logger.js';

/** In-memory TaskService/BoardService, so the HTTP layer can be tested without Postgres. */
export function createMemoryServices() {
  const tasks = new Map<string, Task>();
  const calls: Array<{ op: string; clientId: string | null }> = [];

  const taskService: TaskService = {
    async findById(id) {
      return tasks.get(id) ?? null;
    },
    async create(input, clientId) {
      calls.push({ op: 'create', clientId });
      if (input.id && tasks.has(input.id)) return { task: tasks.get(input.id)!, created: false };
      const inColumn = [...tasks.values()].filter((t) => t.status === input.status);
      const task: Task = {
        id: input.id ?? randomUUID(),
        title: input.title,
        description: input.description,
        priority: input.priority,
        assignee: input.assignee,
        status: input.status,
        position: input.position ?? Math.max(0, ...inColumn.map((t) => t.position)) + POSITION_STEP,
        updatedAt: new Date().toISOString(),
        version: 1,
      };
      tasks.set(task.id, task);
      return { task, created: true };
    },
    async update(id, input, clientId) {
      calls.push({ op: 'update', clientId });
      const current = tasks.get(id);
      if (!current) throw HttpError.notFound(TASK_GONE);
      const defined = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      const next = { ...current, ...defined, version: current.version + 1, updatedAt: new Date().toISOString() };
      tasks.set(id, next);
      return next;
    },
    async remove(id, clientId) {
      calls.push({ op: 'remove', clientId });
      if (!tasks.delete(id)) throw HttpError.notFound(TASK_GONE);
    },
  };

  const boardService: BoardService = {
    async getBoard() {
      const all = [...tasks.values()].sort((a, b) => a.position - b.position);
      return { columns: COLUMNS.map((c) => ({ ...c, tasks: all.filter((t) => t.status === c.id) })) };
    },
  };

  const visitors = new Set<string>();
  const visitorService: VisitorService = {
    async recordVisit(id) {
      visitors.add(id);
      return { totalVisitors: visitors.size, todayVisitors: visitors.size };
    },
    async getStats() {
      return { totalVisitors: visitors.size, todayVisitors: visitors.size };
    },
  };

  return { tasks, calls, taskService, boardService, visitorService };
}

export function testDeps(overrides: Partial<AppDeps> = {}): AppDeps & ReturnType<typeof createMemoryServices> {
  const memory = createMemoryServices();
  return {
    ...memory,
    http: { corsOrigins: ['https://kanban.example.com'], rateLimitPerMinute: 0 },
    chaos: { failureRate: 0, allowHeaders: true },
    hub: new SseHub({ heartbeatMs: 60_000 }),
    health: { pingDatabase: async () => undefined, eventMode: () => 'local', viewers: () => 0 },
    logger: silentLogger,
    ...overrides,
  };
}
