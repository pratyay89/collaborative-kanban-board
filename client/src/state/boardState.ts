import { compareTasks } from '../lib/position';
import type { Task, TaskPatch } from '../types';

/**
 * The board keeps two layers:
 *
 *  - `tasks`: the last state the server confirmed (snapshot, mutation responses
 *    and real-time events), each with a version number.
 *  - `pending`: local mutations still in flight, in the order they were made.
 *
 * What the user sees is `tasks` with `pending` replayed on top. So:
 *  - an optimistic change shows instantly (it is in `pending`);
 *  - a failed change is rolled back by dropping only that mutation, without
 *    restoring an old snapshot that could erase other users' edits;
 *  - a real-time event updates `tasks` underneath, and any field the user is
 *    still saving stays on top until the server answers.
 */
export type PendingMutation =
  | { id: string; kind: 'create'; task: Task }
  | { id: string; kind: 'update'; taskId: string; patch: TaskPatch }
  | { id: string; kind: 'delete'; taskId: string };

export type BoardState = {
  tasks: Record<string, Task>;
  /** Ids deleted on the server. UUIDs are never reused, so late events for them are ignored. */
  deleted: Record<string, true>;
  pending: PendingMutation[];
};

export type BoardAction =
  | { type: 'snapshot'; tasks: Task[] }
  | { type: 'remote/upsert'; task: Task }
  | { type: 'remote/delete'; id: string }
  | { type: 'mutation/start'; mutation: PendingMutation }
  | { type: 'mutation/success'; mutationId: string; task?: Task; deletedId?: string }
  | { type: 'mutation/failure'; mutationId: string; goneId?: string };

export const initialBoardState: BoardState = { tasks: {}, deleted: {}, pending: [] };

function upsert(state: BoardState, task: Task): BoardState {
  if (state.deleted[task.id]) return state;
  const current = state.tasks[task.id];
  if (current && current.version >= task.version) return state; // stale or duplicate
  return { ...state, tasks: { ...state.tasks, [task.id]: task } };
}

function remove(state: BoardState, id: string): BoardState {
  if (state.deleted[id] && !state.tasks[id]) return state;
  const tasks = { ...state.tasks };
  delete tasks[id];
  return { ...state, tasks, deleted: { ...state.deleted, [id]: true } };
}

function dropMutation(state: BoardState, mutationId: string): BoardState {
  const pending = state.pending.filter((m) => m.id !== mutationId);
  return pending.length === state.pending.length ? state : { ...state, pending };
}

export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case 'snapshot': {
      const tasks: Record<string, Task> = {};
      for (const task of action.tasks) {
        if (state.deleted[task.id]) continue;
        const current = state.tasks[task.id];
        tasks[task.id] = current && current.version > task.version ? current : task;
      }
      return { ...state, tasks };
    }
    case 'remote/upsert':
      return upsert(state, action.task);
    case 'remote/delete':
      return remove(state, action.id);
    case 'mutation/start':
      return { ...state, pending: [...state.pending, action.mutation] };
    case 'mutation/success': {
      let next = dropMutation(state, action.mutationId);
      if (action.task) next = upsert(next, action.task);
      if (action.deletedId) next = remove(next, action.deletedId);
      return next;
    }
    case 'mutation/failure': {
      let next = dropMutation(state, action.mutationId);
      if (action.goneId) next = remove(next, action.goneId);
      return next;
    }
  }
}

/** Server state with in-flight local mutations replayed on top. */
export function selectVisibleTasks(state: BoardState): Record<string, Task> {
  if (state.pending.length === 0) return state.tasks;
  const view: Record<string, Task> = { ...state.tasks };
  for (const m of state.pending) {
    if (m.kind === 'create') {
      if (!view[m.task.id] && !state.deleted[m.task.id]) view[m.task.id] = m.task;
    } else if (m.kind === 'update') {
      const task = view[m.taskId];
      if (task) view[m.taskId] = { ...task, ...m.patch };
    } else {
      delete view[m.taskId];
    }
  }
  return view;
}

export function selectPendingIds(state: BoardState): Set<string> {
  const ids = new Set<string>();
  for (const m of state.pending) ids.add(m.kind === 'create' ? m.task.id : m.taskId);
  return ids;
}

export function groupByStatus(tasks: Iterable<Task>, statuses: readonly string[]): Record<string, Task[]> {
  const groups: Record<string, Task[]> = Object.fromEntries(statuses.map((s) => [s, [] as Task[]]));
  for (const task of tasks) groups[task.status]?.push(task);
  for (const s of statuses) groups[s]!.sort(compareTasks);
  return groups;
}
