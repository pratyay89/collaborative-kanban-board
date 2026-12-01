import { describe, expect, it } from 'vitest';
import { positionForDrop } from '../lib/position';
import { matchesFilters, parseFilters, writeFilters } from '../lib/filters';
import type { Task } from '../types';
import { boardReducer, groupByStatus, initialBoardState, selectVisibleTasks, type BoardState } from './boardState';

const task = (over: Partial<Task> = {}): Task => ({
  id: 'a',
  title: 'Write tests',
  description: '',
  priority: 'medium',
  assignee: 'Manab',
  status: 'todo',
  position: 1024,
  updatedAt: '2026-11-30T00:00:00.000Z',
  version: 1,
  ...over,
});

const withTasks = (...tasks: Task[]): BoardState => boardReducer(initialBoardState, { type: 'snapshot', tasks });

describe('optimistic updates', () => {
  it('shows a pending update immediately and keeps it after success', () => {
    let s = withTasks(task());
    s = boardReducer(s, {
      type: 'mutation/start',
      mutation: { id: 'm1', kind: 'update', taskId: 'a', patch: { status: 'done' } },
    });
    expect(selectVisibleTasks(s).a!.status).toBe('done');
    s = boardReducer(s, { type: 'mutation/success', mutationId: 'm1', task: task({ status: 'done', version: 2 }) });
    expect(s.pending).toHaveLength(0);
    expect(selectVisibleTasks(s).a!.status).toBe('done');
  });

  it('rolls back only the failed change, keeping remote edits that arrived meanwhile', () => {
    let s = withTasks(task());
    s = boardReducer(s, {
      type: 'mutation/start',
      mutation: { id: 'm1', kind: 'update', taskId: 'a', patch: { status: 'done' } },
    });
    // Another user edits the description while our move is in flight.
    s = boardReducer(s, { type: 'remote/upsert', task: task({ description: 'From Nilimesh', version: 2 }) });
    const during = selectVisibleTasks(s).a!;
    expect(during.status).toBe('done'); // our pending move stays on top
    expect(during.description).toBe('From Nilimesh'); // their edit is visible
    s = boardReducer(s, { type: 'mutation/failure', mutationId: 'm1' });
    const after = selectVisibleTasks(s).a!;
    expect(after.status).toBe('todo');
    expect(after.description).toBe('From Nilimesh');
  });

  it('keeps a later pending change when an earlier one fails', () => {
    let s = withTasks(task());
    s = boardReducer(s, {
      type: 'mutation/start',
      mutation: { id: 'm1', kind: 'update', taskId: 'a', patch: { priority: 'high' } },
    });
    s = boardReducer(s, {
      type: 'mutation/start',
      mutation: { id: 'm2', kind: 'update', taskId: 'a', patch: { assignee: 'Nilimesh' } },
    });
    s = boardReducer(s, { type: 'mutation/failure', mutationId: 'm1' });
    const t = selectVisibleTasks(s).a!;
    expect(t.priority).toBe('medium');
    expect(t.assignee).toBe('Nilimesh');
  });

  it('restores a task whose delete failed', () => {
    let s = withTasks(task());
    s = boardReducer(s, { type: 'mutation/start', mutation: { id: 'm1', kind: 'delete', taskId: 'a' } });
    expect(selectVisibleTasks(s).a).toBeUndefined();
    s = boardReducer(s, { type: 'mutation/failure', mutationId: 'm1' });
    expect(selectVisibleTasks(s).a).toBeDefined();
  });

  it('removes an optimistic create that failed', () => {
    let s = withTasks();
    s = boardReducer(s, {
      type: 'mutation/start',
      mutation: { id: 'm1', kind: 'create', task: task({ id: 'new', version: 0 }) },
    });
    expect(selectVisibleTasks(s).new).toBeDefined();
    s = boardReducer(s, { type: 'mutation/failure', mutationId: 'm1' });
    expect(selectVisibleTasks(s).new).toBeUndefined();
  });
});

describe('real-time events', () => {
  it('ignores stale or duplicate versions', () => {
    let s = withTasks(task({ version: 3, title: 'Newest' }));
    s = boardReducer(s, { type: 'remote/upsert', task: task({ version: 2, title: 'Older' }) });
    expect(s.tasks.a!.title).toBe('Newest');
  });

  it('does not resurrect a deleted task from a late update', () => {
    let s = withTasks(task());
    s = boardReducer(s, { type: 'remote/delete', id: 'a' });
    s = boardReducer(s, { type: 'remote/upsert', task: task({ version: 5 }) });
    expect(s.tasks.a).toBeUndefined();
  });

  it('a mutation response older than an event already applied does not win', () => {
    let s = withTasks(task());
    s = boardReducer(s, {
      type: 'mutation/start',
      mutation: { id: 'm1', kind: 'update', taskId: 'a', patch: { title: 'Mine' } },
    });
    s = boardReducer(s, { type: 'remote/upsert', task: task({ title: 'Theirs', version: 3 }) });
    s = boardReducer(s, { type: 'mutation/success', mutationId: 'm1', task: task({ title: 'Mine', version: 2 }) });
    expect(selectVisibleTasks(s).a!.title).toBe('Theirs');
  });

  it('a snapshot keeps newer local versions', () => {
    let s = withTasks(task({ version: 4, title: 'Local newer' }));
    s = boardReducer(s, { type: 'snapshot', tasks: [task({ version: 3, title: 'Snapshot older' })] });
    expect(s.tasks.a!.title).toBe('Local newer');
  });

  it('applies a remote delete under a pending update without crashing', () => {
    let s = withTasks(task());
    s = boardReducer(s, {
      type: 'mutation/start',
      mutation: { id: 'm1', kind: 'update', taskId: 'a', patch: { title: 'x' } },
    });
    s = boardReducer(s, { type: 'remote/delete', id: 'a' });
    expect(selectVisibleTasks(s).a).toBeUndefined();
  });
});

describe('ordering', () => {
  it('computes midpoint positions for drops', () => {
    const list = [
      task({ id: 'x', position: 1000 }),
      task({ id: 'y', position: 2000 }),
      task({ id: 'z', position: 3000 }),
    ];
    expect(positionForDrop(list, 'new', 0)).toBe(1000 - 1024);
    expect(positionForDrop(list, 'new', 1)).toBe(1500);
    expect(positionForDrop(list, 'new', 3)).toBe(3000 + 1024);
    // Moving z to the top of its own column
    expect(positionForDrop(list, 'z', 0)).toBe(1000 - 1024);
    // Moving x one down (between y and z)
    expect(positionForDrop(list, 'x', 1)).toBe(2500);
  });

  it('groups and sorts by position with id as tie-breaker', () => {
    const groups = groupByStatus(
      [task({ id: 'b', position: 5 }), task({ id: 'a', position: 5 }), task({ id: 'c', position: 1 })],
      ['todo'],
    );
    expect(groups.todo!.map((t) => t.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('filters and URL', () => {
  it('round-trips through the query string', () => {
    const f = parseFilters('?q=login&priority=high,low,bogus&assignee=Manab&task=123');
    expect(f).toEqual({ q: 'login', priorities: ['low', 'high'], assignee: 'Manab' });
    expect(writeFilters('?task=123', f)).toBe('?task=123&q=login&priority=low%2Chigh&assignee=Manab');
  });

  it('combines search with both filters', () => {
    const t = task({ title: 'Fix login bug', priority: 'high', assignee: 'Manab' });
    expect(matchesFilters(t, { q: 'LOGIN', priorities: ['high'], assignee: 'manab' })).toBe(true);
    expect(matchesFilters(t, { q: 'login', priorities: ['low'], assignee: 'Manab' })).toBe(false);
    expect(matchesFilters(t, { q: 'signup', priorities: [], assignee: null })).toBe(false);
    expect(matchesFilters(task({ assignee: '' }), { q: '', priorities: [], assignee: 'unassigned' })).toBe(true);
  });
});
