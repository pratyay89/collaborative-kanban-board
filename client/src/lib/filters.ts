import { PRIORITIES, type Priority, type Task } from '../types';

export const UNASSIGNED = 'unassigned';

export type Filters = {
  q: string;
  priorities: Priority[];
  /** null = everyone, UNASSIGNED = tasks with no assignee, otherwise a name. */
  assignee: string | null;
};

export const EMPTY_FILTERS: Filters = { q: '', priorities: [], assignee: null };

export function parseFilters(search: string): Filters {
  const params = new URLSearchParams(search);
  const priorities = (params.get('priority') ?? '')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p): p is Priority => (PRIORITIES as readonly string[]).includes(p));
  const assignee = params.get('assignee');
  return {
    q: params.get('q') ?? '',
    priorities: PRIORITIES.filter((p) => priorities.includes(p)), // canonical order, no duplicates
    assignee: assignee ? assignee : null,
  };
}

/** Returns the new query string, keeping unrelated params (e.g. the open task). */
export function writeFilters(search: string, filters: Filters): string {
  const params = new URLSearchParams(search);
  const set = (key: string, value: string) => (value ? params.set(key, value) : params.delete(key));
  set('q', filters.q);
  set('priority', filters.priorities.join(','));
  set('assignee', filters.assignee ?? '');
  const out = params.toString();
  return out ? `?${out}` : '';
}

export function hasActiveFilters(filters: Filters): boolean {
  return filters.q.trim() !== '' || filters.priorities.length > 0 || filters.assignee !== null;
}

export function matchesFilters(task: Task, filters: Filters): boolean {
  const q = filters.q.trim().toLowerCase();
  if (q && !task.title.toLowerCase().includes(q)) return false;
  if (filters.priorities.length > 0 && !filters.priorities.includes(task.priority)) return false;
  if (filters.assignee !== null) {
    if (filters.assignee === UNASSIGNED) return task.assignee.trim() === '';
    return task.assignee.trim().toLowerCase() === filters.assignee.trim().toLowerCase();
  }
  return true;
}
