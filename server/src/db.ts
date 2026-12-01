import pg from 'pg';
import { config } from './config.js';
import type { Task } from './types.js';

// Return BIGINT/NUMERIC as JS numbers where we use them (version is INTEGER already).
pg.types.setTypeParser(pg.types.builtins.FLOAT8, (v) => Number(v));

export function sslOption(url: string): pg.ConnectionConfig['ssl'] {
  const flag = config.databaseSsl?.toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'off') return false;
  if (flag === 'true' || flag === '1' || flag === 'on') return { rejectUnauthorized: false };
  if (url.includes('sslmode=disable')) return false;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  // Local and private-network hosts (e.g. Render's internal "dpg-xxx-a") don't need TLS;
  // public managed hosts (Neon, Supabase, Render external URLs) do. Their certificates
  // are not always in Node's default store, hence rejectUnauthorized: false.
  const isPrivate = !host.includes('.') || /^(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.)/.test(host);
  return isPrivate ? false : { rejectUnauthorized: false };
}

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: sslOption(config.databaseUrl),
  max: 10,
  idleTimeoutMillis: 30_000,
});

pool.on('error', (err) => {
  console.error('[db] idle client error', err.message);
});

export type TaskRow = {
  id: string;
  title: string;
  description: string;
  priority: Task['priority'];
  assignee: string;
  status: string;
  position: number;
  version: number;
  updated_at: Date;
};

export function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    priority: row.priority,
    assignee: row.assignee,
    status: row.status,
    position: row.position,
    updatedAt: row.updated_at.toISOString(),
    version: row.version,
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tasks (
  id          uuid PRIMARY KEY,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000),
  priority    text NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
  assignee    text NOT NULL DEFAULT '' CHECK (char_length(assignee) <= 80),
  status      text NOT NULL CHECK (status IN ('backlog', 'todo', 'in_progress', 'done')),
  position    double precision NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tasks_status_position_idx ON tasks (status, position, id);
`;

const SEED_TASKS: Array<Pick<Task, 'title' | 'description' | 'priority' | 'assignee' | 'status'>> = [
  {
    title: 'Define API contract for board events',
    description: 'Document payloads for task.created, task.updated and task.deleted.',
    priority: 'high',
    assignee: 'Debayan',
    status: 'done',
  },
  {
    title: 'Set up PostgreSQL schema',
    description: 'Tasks table with fractional positions and a per-task version counter.',
    priority: 'medium',
    assignee: 'Nilimesh',
    status: 'done',
  },
  {
    title: 'Drag and drop between columns',
    description: 'Reorder within a column and move across columns. Persist status and position.',
    priority: 'high',
    assignee: 'Shanif',
    status: 'in_progress',
  },
  {
    title: 'Optimistic updates with rollback',
    description: 'Apply changes instantly. Undo only the failed change if the API rejects it.',
    priority: 'high',
    assignee: 'Shanif',
    status: 'in_progress',
  },
  {
    title: 'Search and filter toolbar',
    description: 'Title search plus priority and assignee filters, synced to the URL.',
    priority: 'medium',
    assignee: 'Manab',
    status: 'todo',
  },
  {
    title: 'Task detail drawer',
    description: 'Edit description, priority, assignee and status without leaving the board.',
    priority: 'medium',
    assignee: 'Nilimesh',
    status: 'todo',
  },
  {
    title: 'Reconnect logic for the event stream',
    description: 'Resync the board after the connection drops.',
    priority: 'low',
    assignee: 'Debayan',
    status: 'todo',
  },
  {
    title: 'Keyboard shortcuts',
    description: '"/" focuses search, "n" opens a new task.',
    priority: 'low',
    assignee: '',
    status: 'backlog',
  },
  {
    title: 'Dark mode',
    description: 'Follow the system colour scheme.',
    priority: 'low',
    assignee: 'Manab',
    status: 'backlog',
  },
  {
    title: 'Load test the event stream',
    description: 'Check memory with 500 concurrent viewers.',
    priority: 'medium',
    assignee: 'Sayantan',
    status: 'backlog',
  },
];

export async function migrate(): Promise<void> {
  const client = await pool.connect();
  try {
    // Serialize migrations if several instances boot at once.
    await client.query('SELECT pg_advisory_lock(424242)');
    await client.query(SCHEMA);
    if (!config.seed) return;
    const { rows } = await client.query<{ count: string }>('SELECT count(*) FROM tasks');
    if (Number(rows[0]?.count ?? 0) > 0) return;
    const positions = new Map<string, number>();
    for (const t of SEED_TASKS) {
      const pos = (positions.get(t.status) ?? 0) + 1024;
      positions.set(t.status, pos);
      await client.query(
        `INSERT INTO tasks (id, title, description, priority, assignee, status, position)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
        [t.title, t.description, t.priority, t.assignee, t.status, pos],
      );
    }
    console.log(`[db] seeded ${SEED_TASKS.length} demo tasks`);
  } finally {
    await client.query('SELECT pg_advisory_unlock(424242)').catch(() => undefined);
    client.release();
  }
}
