import type { COLUMNS, PRIORITIES } from './task.constants.js';

export type Status = (typeof COLUMNS)[number]['id'];
export type Priority = (typeof PRIORITIES)[number];

/** The Task shape from the brief, plus `version`. */
export type Task = {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  assignee: string;
  status: string; // column the task belongs to
  position: number; // order within the column
  updatedAt: string; // ISO timestamp
  /** Incremented on every write. Lets clients discard stale or out-of-order updates. */
  version: number;
};

/** A row of the `tasks` table. */
export type TaskRow = {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  assignee: string;
  status: Status;
  position: number;
  version: number;
  created_at: Date;
  updated_at: Date;
};

export type BoardColumn = { id: Status; title: string; tasks: Task[] };
export type Board = { columns: BoardColumn[] };
