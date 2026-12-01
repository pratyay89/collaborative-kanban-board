/** The four board columns, in display order. `id` is the value stored in `task.status`. */
export const COLUMNS = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'todo', title: 'Todo' },
  { id: 'in_progress', title: 'In Progress' },
  { id: 'done', title: 'Done' },
] as const;

type ColumnId = (typeof COLUMNS)[number]['id'];
export const STATUSES = COLUMNS.map((c) => c.id) as [ColumnId, ...ColumnId[]];
export const PRIORITIES = ['low', 'medium', 'high'] as const;

/** Gap between tasks when a column is (re)numbered or a task is appended. */
export const POSITION_STEP = 1024;
/** Below this gap between neighbours the column is renumbered, to keep float precision healthy. */
export const MIN_POSITION_GAP = 1e-6;
/** Positions beyond this magnitude also trigger a renumber. */
export const MAX_POSITION = 1e12;

export const LIMITS = { title: 200, description: 5000, assignee: 80 } as const;
