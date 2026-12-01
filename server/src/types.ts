export const COLUMNS = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'todo', title: 'Todo' },
  { id: 'in_progress', title: 'In Progress' },
  { id: 'done', title: 'Done' },
] as const;

export type Status = (typeof COLUMNS)[number]['id'];
export const STATUSES = COLUMNS.map((c) => c.id) as [Status, ...Status[]];

export const PRIORITIES = ['low', 'medium', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];

export type Task = {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  assignee: string;
  status: string; // column the task belongs to
  position: number; // order within the column
  updatedAt: string; // ISO timestamp
  /** Monotonic per-task revision. Lets clients discard stale or out-of-order updates. */
  version: number;
};

export type TaskEvent =
  | { type: 'task.created'; task: Task; clientId: string | null }
  | { type: 'task.updated'; task: Task; clientId: string | null }
  | { type: 'task.deleted'; id: string; version: number; clientId: string | null };
