import type { Task } from '../modules/tasks/task.types.js';

/** A change to a task. `clientId` identifies the browser tab that caused it (X-Client-Id). */
export type TaskEvent =
  | { type: 'task.created'; task: Task; clientId: string | null }
  | { type: 'task.updated'; task: Task; clientId: string | null }
  | { type: 'task.deleted'; id: string; version: number; clientId: string | null };

/** Everything sent on GET /api/events. */
export type StreamMessage =
  | TaskEvent
  /** Sent once the stream is subscribed. Clients fetch the board after this so nothing is missed. */
  | { type: 'ready'; connectionId: string }
  /** Number of open streams (people viewing the board). */
  | { type: 'presence'; count: number }
  /** Events may have been missed (e.g. the LISTEN connection dropped): refetch the board. */
  | { type: 'resync' }
  /** Visitor counter changed (new visitor, or first visit today). */
  | { type: 'stats'; totalVisitors: number; todayVisitors: number };
