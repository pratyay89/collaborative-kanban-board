import type { Queryable } from '../../db/pool.js';
import type { TransactionRunner, UnitOfWork } from '../../db/unit-of-work.js';
import type { TaskEvent } from '../../events/event.types.js';
import { HttpError } from '../../utils/http-error.js';
import { toTask } from './task.mapper.js';
import { needsRebalance } from './task.position.js';
import type { TaskRepository } from './task.repository.js';
import type { CreateTaskInput, UpdateTaskInput } from './task.schema.js';
import type { Task } from './task.types.js';

export const TASK_GONE = 'Task not found. It may have been deleted.';

export interface TaskService {
  findById(id: string): Promise<Task | null>;
  /** `created` is false when a task with the same client-generated id already existed. */
  create(input: CreateTaskInput, clientId: string | null): Promise<{ task: Task; created: boolean }>;
  update(id: string, input: UpdateTaskInput, clientId: string | null): Promise<Task>;
  remove(id: string, clientId: string | null): Promise<void>;
}

export type TaskServiceDeps = {
  db: Queryable;
  transaction: TransactionRunner<TaskEvent>;
  repo: TaskRepository;
};

/**
 * Business rules for tasks. Every write runs in one transaction and emits events
 * that are delivered only if it commits.
 */
export function createTaskService({ db, transaction, repo }: TaskServiceDeps): TaskService {
  /**
   * After a task lands at `task.position`, renumber its column if it's too close to a
   * neighbour. Other tasks that moved are broadcast as updates.
   */
  async function rebalanceIfCrowded({ tx, emit }: UnitOfWork<TaskEvent>, task: Task, clientId: string | null) {
    const { prev, next } = await repo.neighbours(tx, task.status, task.id, task.position);
    if (!needsRebalance(task.position, prev, next)) return task;
    let result = task;
    for (const row of await repo.renumberColumn(tx, task.status, task.id)) {
      const moved = toTask(row);
      if (moved.id === task.id) result = moved;
      else emit({ type: 'task.updated', task: moved, clientId });
    }
    return result;
  }

  return {
    async findById(id) {
      const row = await repo.findById(db, id);
      return row ? toTask(row) : null;
    },

    create(input, clientId) {
      return transaction(async (uow) => {
        const position = input.position ?? (await repo.endOfColumn(uow.tx, input.status));
        const row = await repo.insert(uow.tx, { ...input, position });
        if (!row) {
          // The same client-generated id was already created (e.g. a retried request).
          const existing = input.id ? await repo.findById(uow.tx, input.id) : null;
          if (!existing) throw HttpError.conflict('Task id already used');
          return { task: toTask(existing), created: false };
        }
        const task = await rebalanceIfCrowded(uow, toTask(row), clientId);
        uow.emit({ type: 'task.created', task, clientId });
        return { task, created: true };
      });
    },

    update(id, input, clientId) {
      return transaction(async (uow) => {
        const before = await repo.findById(uow.tx, id, { forUpdate: true });
        if (!before) throw HttpError.notFound(TASK_GONE);

        const patch: UpdateTaskInput = { ...input };
        // Moving to another column without a position: append to the end of it.
        if (input.status !== undefined && input.status !== before.status && input.position === undefined) {
          patch.position = await repo.endOfColumn(uow.tx, input.status);
        }

        const row = await repo.update(uow.tx, id, patch);
        if (!row) throw HttpError.notFound(TASK_GONE);
        let task = toTask(row);
        if (patch.position !== undefined) task = await rebalanceIfCrowded(uow, task, clientId);
        uow.emit({ type: 'task.updated', task, clientId });
        return task;
      });
    },

    async remove(id, clientId) {
      await transaction(async ({ tx, emit }) => {
        const deleted = await repo.delete(tx, id);
        if (!deleted) throw HttpError.notFound(TASK_GONE);
        // version + 1 so a late update for this task is always older than its deletion.
        emit({ type: 'task.deleted', id: deleted.id, version: deleted.version + 1, clientId });
      });
    },
  };
}
