import type pg from 'pg';
import { z } from 'zod';
import { pool, rowToTask, type TaskRow } from './db.js';
import { withTransaction } from './events.js';
import { COLUMNS, PRIORITIES, STATUSES, type Task } from './types.js';

export const POSITION_STEP = 1024;
/** Below this gap between neighbours we renumber the column to keep float precision healthy. */
const MIN_GAP = 1e-6;

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

const title = z.string().trim().min(1, 'Title is required').max(200, 'Title must be 200 characters or fewer');
const description = z.string().max(5000, 'Description must be 5000 characters or fewer');
const assignee = z.string().trim().max(80, 'Assignee must be 80 characters or fewer');
const position = z.number().refine(Number.isFinite, 'Position must be a finite number');

export const createTaskSchema = z.object({
  id: z.uuid().optional(),
  title,
  description: description.default(''),
  priority: z.enum(PRIORITIES).default('medium'),
  assignee: assignee.default(''),
  status: z.enum(STATUSES).default('backlog'),
  position: position.optional(),
});

export const updateTaskSchema = z
  .object({
    title: title.optional(),
    description: description.optional(),
    priority: z.enum(PRIORITIES).optional(),
    assignee: assignee.optional(),
    status: z.enum(STATUSES).optional(),
    position: position.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw new HttpError(400, issues[0]?.message ?? 'Invalid request body', issues);
  }
  return result.data;
}

export async function getBoard() {
  const { rows } = await pool.query<TaskRow>('SELECT * FROM tasks ORDER BY status, position, id');
  const byStatus = new Map<string, Task[]>(COLUMNS.map((c) => [c.id, []]));
  for (const row of rows) byStatus.get(row.status)?.push(rowToTask(row));
  return {
    columns: COLUMNS.map((c) => ({ id: c.id, title: c.title, tasks: byStatus.get(c.id) ?? [] })),
  };
}

async function endOfColumn(tx: pg.PoolClient, status: string): Promise<number> {
  const { rows } = await tx.query<{ max: number | null }>('SELECT max(position) AS max FROM tasks WHERE status = $1', [
    status,
  ]);
  return (rows[0]?.max ?? 0) + POSITION_STEP;
}

/**
 * Positions are fractional: a move writes one row (the midpoint between its new
 * neighbours). If repeated inserts at the same spot exhaust float precision, or two
 * clients drop into the same slot, renumber the column once and broadcast the result.
 */
async function rebalanceIfCrowded(tx: pg.PoolClient, task: Task, emitUpdate: (task: Task) => void): Promise<Task> {
  const { rows } = await tx.query<{ prev: number | null; next: number | null }>(
    `SELECT
       (SELECT max(position) FROM tasks WHERE status = $1 AND id <> $2 AND position <= $3) AS prev,
       (SELECT min(position) FROM tasks WHERE status = $1 AND id <> $2 AND position >= $3) AS next`,
    [task.status, task.id, task.position],
  );
  const { prev, next } = rows[0] ?? { prev: null, next: null };
  const crowded =
    (prev !== null && task.position - prev < MIN_GAP) ||
    (next !== null && next - task.position < MIN_GAP) ||
    Math.abs(task.position) > 1e12;
  if (!crowded) return task;

  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`column:${task.status}`]);
  const updated = await tx.query<TaskRow>(
    `WITH ordered AS (
       SELECT id, row_number() OVER (ORDER BY position, (id = $2) DESC, id) * $3::float8 AS pos
       FROM tasks WHERE status = $1
     )
     UPDATE tasks t
        SET position = o.pos, version = t.version + 1, updated_at = now()
       FROM ordered o
      WHERE t.id = o.id AND t.position <> o.pos
      RETURNING t.*`,
    [task.status, task.id, POSITION_STEP],
  );
  let result = task;
  for (const row of updated.rows) {
    const t = rowToTask(row);
    if (t.id === task.id) result = t;
    else emitUpdate(t);
  }
  return result;
}

export async function createTask(
  input: CreateTaskInput,
  clientId: string | null,
): Promise<{ task: Task; created: boolean }> {
  return withTransaction(async (tx, emit) => {
    const pos = input.position ?? (await endOfColumn(tx, input.status));
    const inserted = await tx.query<TaskRow>(
      `INSERT INTO tasks (id, title, description, priority, assignee, status, position)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING
       RETURNING *`,
      [input.id ?? null, input.title, input.description, input.priority, input.assignee, input.status, pos],
    );
    const row = inserted.rows[0];
    if (!row) {
      // Same client-generated id was already created (e.g. a retried request): idempotent.
      const existing = await tx.query<TaskRow>('SELECT * FROM tasks WHERE id = $1', [input.id]);
      if (!existing.rows[0]) throw new HttpError(409, 'Task id already used');
      return { task: rowToTask(existing.rows[0]), created: false };
    }
    let task = rowToTask(row);
    task = await rebalanceIfCrowded(tx, task, (t) => emit({ type: 'task.updated', task: t, clientId }));
    emit({ type: 'task.created', task, clientId });
    return { task, created: true };
  });
}

const COLUMN_FOR: Record<keyof UpdateTaskInput, string> = {
  title: 'title',
  description: 'description',
  priority: 'priority',
  assignee: 'assignee',
  status: 'status',
  position: 'position',
};

export async function updateTask(id: string, input: UpdateTaskInput, clientId: string | null): Promise<Task> {
  return withTransaction(async (tx, emit) => {
    const current = await tx.query<TaskRow>('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [id]);
    const before = current.rows[0];
    if (!before) throw new HttpError(404, 'Task not found. It may have been deleted.');

    const patch: Partial<Record<keyof UpdateTaskInput, unknown>> = { ...input };
    const statusChanged = input.status !== undefined && input.status !== before.status;
    if (statusChanged && input.position === undefined) {
      patch.position = await endOfColumn(tx, input.status!);
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [key, value] of Object.entries(patch) as Array<[keyof UpdateTaskInput, unknown]>) {
      if (value === undefined) continue;
      values.push(value);
      sets.push(`${COLUMN_FOR[key]} = $${values.length}`);
    }
    values.push(id);
    const updated = await tx.query<TaskRow>(
      `UPDATE tasks SET ${sets.join(', ')}, version = version + 1, updated_at = now()
        WHERE id = $${values.length} RETURNING *`,
      values,
    );
    let task = rowToTask(updated.rows[0]!);
    if (patch.position !== undefined) {
      task = await rebalanceIfCrowded(tx, task, (t) => emit({ type: 'task.updated', task: t, clientId }));
    }
    emit({ type: 'task.updated', task, clientId });
    return task;
  });
}

export async function deleteTask(id: string, clientId: string | null): Promise<void> {
  await withTransaction(async (tx, emit) => {
    const { rows } = await tx.query<{ id: string; version: number }>(
      'DELETE FROM tasks WHERE id = $1 RETURNING id, version',
      [id],
    );
    const row = rows[0];
    if (!row) throw new HttpError(404, 'Task not found. It may have been deleted.');
    emit({ type: 'task.deleted', id: row.id, version: row.version + 1, clientId });
  });
}
