import type { Task, TaskRow } from './task.types.js';

/** Database row -> API shape (camelCase, ISO timestamp, no internal columns). */
export function toTask(row: TaskRow): Task {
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
