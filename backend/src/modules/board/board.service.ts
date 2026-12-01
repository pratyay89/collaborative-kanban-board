import type { Queryable } from '../../db/pool.js';
import { COLUMNS } from '../tasks/task.constants.js';
import { toTask } from '../tasks/task.mapper.js';
import type { TaskRepository } from '../tasks/task.repository.js';
import type { Board, Task } from '../tasks/task.types.js';

export interface BoardService {
  getBoard(): Promise<Board>;
}

/** Groups all tasks by column, in column order, each column sorted by position. */
export function createBoardService({ db, repo }: { db: Queryable; repo: TaskRepository }): BoardService {
  return {
    async getBoard() {
      const byStatus = new Map<string, Task[]>(COLUMNS.map((c) => [c.id, []]));
      for (const row of await repo.listAll(db)) byStatus.get(row.status)?.push(toTask(row));
      return { columns: COLUMNS.map((c) => ({ id: c.id, title: c.title, tasks: byStatus.get(c.id) ?? [] })) };
    },
  };
}
