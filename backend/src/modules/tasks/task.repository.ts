import type { Queryable } from '../../db/pool.js';
import { POSITION_STEP } from './task.constants.js';
import type { UpdateTaskInput } from './task.schema.js';
import type { TaskRow } from './task.types.js';

/** Fields written on insert. */
export type NewTaskRow = Pick<TaskRow, 'title' | 'description' | 'priority' | 'assignee' | 'status' | 'position'> & {
  id?: string;
};

/** Whitelist mapping from patch keys to columns (user input is never interpolated into SQL). */
const COLUMN_FOR: Record<keyof UpdateTaskInput, string> = {
  title: 'title',
  description: 'description',
  priority: 'priority',
  assignee: 'assignee',
  status: 'status',
  position: 'position',
};

/**
 * Data access for the tasks table: SQL only, no business rules. Every method takes
 * the connection to use, so the service decides what runs inside a transaction.
 */
export const taskRepository = {
  async listAll(db: Queryable): Promise<TaskRow[]> {
    const { rows } = await db.query<TaskRow>('SELECT * FROM tasks ORDER BY status, position, id');
    return rows;
  },

  async findById(db: Queryable, id: string, opts: { forUpdate?: boolean } = {}): Promise<TaskRow | null> {
    const sql = `SELECT * FROM tasks WHERE id = $1${opts.forUpdate ? ' FOR UPDATE' : ''}`;
    const { rows } = await db.query<TaskRow>(sql, [id]);
    return rows[0] ?? null;
  },

  /** Inserts a task. Returns null if a task with the same id already exists. */
  async insert(db: Queryable, t: NewTaskRow): Promise<TaskRow | null> {
    const { rows } = await db.query<TaskRow>(
      `INSERT INTO tasks (id, title, description, priority, assignee, status, position)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING
       RETURNING *`,
      [t.id ?? null, t.title, t.description, t.priority, t.assignee, t.status, t.position],
    );
    return rows[0] ?? null;
  },

  /** Applies a partial update and bumps version/updated_at. Returns null if the task is gone. */
  async update(db: Queryable, id: string, patch: UpdateTaskInput): Promise<TaskRow | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [key, value] of Object.entries(patch) as Array<[keyof UpdateTaskInput, unknown]>) {
      if (value === undefined || !(key in COLUMN_FOR)) continue;
      values.push(value);
      sets.push(`${COLUMN_FOR[key]} = $${values.length}`);
    }
    sets.push('version = version + 1', 'updated_at = now()');
    values.push(id);
    const { rows } = await db.query<TaskRow>(
      `UPDATE tasks SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    return rows[0] ?? null;
  },

  async delete(db: Queryable, id: string): Promise<{ id: string; version: number } | null> {
    const { rows } = await db.query<{ id: string; version: number }>(
      'DELETE FROM tasks WHERE id = $1 RETURNING id, version',
      [id],
    );
    return rows[0] ?? null;
  },

  /** Position just after the last task of a column. */
  async endOfColumn(db: Queryable, status: string): Promise<number> {
    const { rows } = await db.query<{ max: number | null }>(
      'SELECT max(position) AS max FROM tasks WHERE status = $1',
      [status],
    );
    return (rows[0]?.max ?? 0) + POSITION_STEP;
  },

  /** Closest positions on either side of `position` in a column, ignoring task `id`. */
  async neighbours(
    db: Queryable,
    status: string,
    id: string,
    position: number,
  ): Promise<{ prev: number | null; next: number | null }> {
    const { rows } = await db.query<{ prev: number | null; next: number | null }>(
      `SELECT
         (SELECT max(position) FROM tasks WHERE status = $1 AND id <> $2 AND position <= $3) AS prev,
         (SELECT min(position) FROM tasks WHERE status = $1 AND id <> $2 AND position >= $3) AS next`,
      [status, id, position],
    );
    return rows[0] ?? { prev: null, next: null };
  },

  /**
   * Renumbers a column to STEP, 2*STEP, ... keeping the current order (ties go to
   * `preferFirstId`). Serialized per column with an advisory lock. Returns only the
   * rows whose position changed.
   */
  async renumberColumn(db: Queryable, status: string, preferFirstId: string): Promise<TaskRow[]> {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`column:${status}`]);
    const { rows } = await db.query<TaskRow>(
      `WITH ordered AS (
         SELECT id, row_number() OVER (ORDER BY position, (id = $2) DESC, id) * $3::float8 AS pos
         FROM tasks WHERE status = $1
       )
       UPDATE tasks t
          SET position = o.pos, version = t.version + 1, updated_at = now()
         FROM ordered o
        WHERE t.id = o.id AND t.position <> o.pos
        RETURNING t.*`,
      [status, preferFirstId, POSITION_STEP],
    );
    return rows;
  },
};

export type TaskRepository = typeof taskRepository;
