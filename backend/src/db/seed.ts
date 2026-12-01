import type pg from 'pg';
import { POSITION_STEP } from '../modules/tasks/task.constants.js';
import type { Priority, Status } from '../modules/tasks/task.types.js';
import type { Logger } from '../utils/logger.js';

type SeedTask = { title: string; description: string; priority: Priority; assignee: string; status: Status };

export const SEED_TASKS: SeedTask[] = [
  { title: 'Define API contract for board events', description: 'Document payloads for task.created, task.updated and task.deleted.', priority: 'high', assignee: 'Debayan', status: 'done' },
  { title: 'Set up PostgreSQL schema', description: 'Tasks table with fractional positions and a per-task version counter.', priority: 'medium', assignee: 'Nilimesh', status: 'done' },
  { title: 'Drag and drop between columns', description: 'Reorder within a column and move across columns. Persist status and position.', priority: 'high', assignee: 'Shanif', status: 'in_progress' },
  { title: 'Optimistic updates with rollback', description: 'Apply changes instantly. Undo only the failed change if the API rejects it.', priority: 'high', assignee: 'Shanif', status: 'in_progress' },
  { title: 'Search and filter toolbar', description: 'Title search plus priority and assignee filters, synced to the URL.', priority: 'medium', assignee: 'Manab', status: 'todo' },
  { title: 'Task detail drawer', description: 'Edit description, priority, assignee and status without leaving the board.', priority: 'medium', assignee: 'Nilimesh', status: 'todo' },
  { title: 'Reconnect logic for the event stream', description: 'Resync the board after the connection drops.', priority: 'low', assignee: 'Debayan', status: 'todo' },
  { title: 'Keyboard shortcuts', description: '"/" focuses search, "n" opens a new task.', priority: 'low', assignee: '', status: 'backlog' },
  { title: 'Dark mode', description: 'Follow the system colour scheme.', priority: 'low', assignee: 'Manab', status: 'backlog' },
  { title: 'Load test the event stream', description: 'Check memory with 500 concurrent viewers.', priority: 'medium', assignee: 'Sayantan', status: 'backlog' },
];

/** Inserts demo tasks when the board is empty. Returns how many were added. */
export async function seedIfEmpty(pool: pg.Pool, logger: Logger): Promise<number> {
  const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM tasks');
  if ((rows[0]?.n ?? 0) > 0) return 0;
  const positions = new Map<string, number>();
  const values: unknown[] = [];
  const tuples = SEED_TASKS.map((t, i) => {
    const pos = (positions.get(t.status) ?? 0) + POSITION_STEP;
    positions.set(t.status, pos);
    values.push(t.title, t.description, t.priority, t.assignee, t.status, pos);
    const b = i * 6;
    return `(gen_random_uuid(), $${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`;
  });
  await pool.query(
    `INSERT INTO tasks (id, title, description, priority, assignee, status, position) VALUES ${tuples.join(', ')}`,
    values,
  );
  logger.info('seeded demo tasks', { count: SEED_TASKS.length });
  return SEED_TASKS.length;
}
