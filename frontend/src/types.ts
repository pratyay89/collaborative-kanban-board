export const COLUMNS = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'todo', title: 'Todo' },
  { id: 'in_progress', title: 'In Progress' },
  { id: 'done', title: 'Done' },
] as const;

export type Status = (typeof COLUMNS)[number]['id'];
export const STATUSES: readonly Status[] = COLUMNS.map((c) => c.id);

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
  /** Server revision counter, used to ignore stale/out-of-order updates. */
  version: number;
};

export type EditableFields = Pick<Task, 'title' | 'description' | 'priority' | 'assignee' | 'status'>;
export type TaskPatch = Partial<EditableFields & Pick<Task, 'position'>>;

export type BoardResponse = {
  columns: Array<{ id: string; title: string; tasks: Task[] }>;
};

/** Anonymous visitor counter (distinct browsers). */
export type VisitorStats = { totalVisitors: number; todayVisitors: number };

export type StreamMessage =
  | { type: 'ready'; connectionId: string }
  | { type: 'presence'; count: number }
  | { type: 'resync' }
  | ({ type: 'stats' } & VisitorStats)
  | { type: 'task.created'; task: Task; clientId: string | null }
  | { type: 'task.updated'; task: Task; clientId: string | null }
  | { type: 'task.deleted'; id: string; version: number; clientId: string | null };

export type TaskEvent = Extract<StreamMessage, { type: `task.${string}` }>;

export function isStatus(value: string): value is Status {
  return (STATUSES as readonly string[]).includes(value);
}

export function columnTitle(status: string): string {
  return COLUMNS.find((c) => c.id === status)?.title ?? status;
}
