import { DragDropContext, type DropResult } from '@hello-pangea/dnd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { simulation } from './api/client';
import { Column } from './components/Column';
import { InteractiveBackground } from './components/InteractiveBackground';
import { TaskDrawer } from './components/TaskDrawer';
import { Toasts } from './components/Toasts';
import { Toolbar } from './components/Toolbar';
import { useTheme } from './hooks/useTheme';
import { useToasts } from './hooks/useToasts';
import { useUrlState } from './hooks/useUrlState';
import { EMPTY_FILTERS, hasActiveFilters, matchesFilters } from './lib/filters';
import { fx, statusColor } from './lib/fx';
import { POSITION_STEP, positionForDrop } from './lib/position';
import { groupByStatus } from './state/boardState';
import { useBoard, type ConnectionState } from './state/useBoard';
import { COLUMNS, STATUSES, isStatus, type EditableFields, type TaskPatch, type VisitorStats } from './types';

export function App() {
  const { toasts, dismiss, notify } = useToasts();
  const board = useBoard(notify);
  const { filters, setFilters, openTaskId, openTask } = useUrlState();
  const [creating, setCreating] = useState<string | null>(null); // status of the new task, or null
  const searchRef = useRef<HTMLInputElement>(null);

  const allTasks = useMemo(() => Object.values(board.tasks), [board.tasks]);
  const filteredTasks = useMemo(() => allTasks.filter((t) => matchesFilters(t, filters)), [allTasks, filters]);
  const columns = useMemo(() => groupByStatus(filteredTasks, STATUSES), [filteredTasks]);
  const totals = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of allTasks) counts[t.status] = (counts[t.status] ?? 0) + 1;
    return counts;
  }, [allTasks]);
  const assignees = useMemo(() => {
    const seen = new Map<string, string>();
    for (const t of allTasks) {
      const name = t.assignee.trim();
      if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [allTasks]);
  const filtered = hasActiveFilters(filters);

  const onDragEnd = useCallback(
    ({ draggableId, source, destination }: DropResult) => {
      fx.dragging(false);
      if (!destination) return;
      if (destination.droppableId === source.droppableId && destination.index === source.index) return;
      const task = board.tasks[draggableId];
      if (!task || !isStatus(destination.droppableId)) return;
      const list = columns[destination.droppableId] ?? [];
      const position = positionForDrop(list, draggableId, destination.index);
      const patch: TaskPatch =
        destination.droppableId === task.status ? { position } : { status: destination.droppableId, position };
      board.updateTask(draggableId, patch);
      fx.rippleAtTask(draggableId, statusColor(destination.droppableId), 1.1);
    },
    [board.tasks, board.updateTask, columns],
  );

  const endOf = useCallback(
    (status: string) =>
      allTasks.filter((t) => t.status === status).reduce((max, t) => Math.max(max, t.position), 0) + POSITION_STEP,
    [allTasks],
  );

  const onQuickAdd = useCallback(
    (status: string, title: string) => {
      const id = board.createTask({ title, description: '', priority: 'medium', assignee: '', status }, endOf(status));
      fx.rippleAtTask(id, statusColor(status), 0.8);
    },
    [board.createTask, endOf],
  );

  const onSave = useCallback(
    (id: string, patch: Partial<EditableFields>) => {
      const task = board.tasks[id];
      if (!task) return;
      const full: TaskPatch = { ...patch };
      // A status change from the drawer puts the task at the bottom of its new column.
      if (patch.status !== undefined && patch.status !== task.status) full.position = endOf(patch.status);
      board.updateTask(id, full);
    },
    [board.tasks, board.updateTask, endOf],
  );

  // Keyboard shortcuts: "/" search, "n" new task.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (typing || e.metaKey || e.ctrlKey || e.altKey || openTaskId || creating) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'n') {
        e.preventDefault();
        setCreating('backlog');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openTaskId, creating]);

  const openTask_ = openTaskId ? board.tasks[openTaskId] : undefined;

  return (
    <div className="app">
      <InteractiveBackground />
      <div className="chrome">
        <header className="topbar">
          <div className="brand">
            <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
              <rect width="32" height="32" rx="7" className="brand__tile" />
              <rect x="6" y="7" width="5" height="18" rx="1.5" fill="#8a93a8" />
              <rect x="13.5" y="7" width="5" height="12" rx="1.5" fill="#5b7cfa" />
              <rect x="21" y="7" width="5" height="8" rx="1.5" fill="#f2b33d" />
            </svg>
            <h1>Team board</h1>
          </div>
          <div className="topbar__right">
            <ConnectionPill state={board.connection} viewers={board.viewers} />
            <ThemeSwitch />
            <SimulationMenu />
            <button type="button" className="btn btn--primary" onClick={() => setCreating('backlog')}>
              New task
            </button>
          </div>
        </header>

        <Toolbar
          ref={searchRef}
          filters={filters}
          assignees={assignees}
          shown={filteredTasks.length}
          total={allTasks.length}
          onChange={setFilters}
          onClear={() => setFilters(EMPTY_FILTERS)}
        />
      </div>

      <main className="board-wrap">
        {board.load.status === 'loading' && allTasks.length === 0 ? (
          <BoardSkeleton />
        ) : board.load.status === 'error' ? (
          <div className="board-error" role="alert">
            <h2>The board didn't load</h2>
            <p>{board.load.message}</p>
            <button type="button" className="btn btn--primary" onClick={board.reload}>
              Try again
            </button>
          </div>
        ) : (
          <DragDropContext onDragStart={() => fx.dragging(true)} onDragEnd={onDragEnd}>
            <div className="board">
              {COLUMNS.map((c) => (
                <Column
                  key={c.id}
                  id={c.id}
                  title={c.title}
                  tasks={columns[c.id] ?? []}
                  total={totals[c.id] ?? 0}
                  filtered={filtered}
                  query={filters.q}
                  pendingIds={board.pendingIds}
                  flashing={board.flashing}
                  onOpen={openTask}
                  onQuickAdd={onQuickAdd}
                />
              ))}
            </div>
          </DragDropContext>
        )}
      </main>

      <VisitorStrip online={board.connection === 'live' ? board.viewers : null} stats={board.visitors} />

      {openTaskId && board.load.status !== 'loading' && (
        <TaskDrawer
          key={openTaskId}
          mode="edit"
          taskId={openTaskId}
          task={openTask_}
          saving={board.pendingIds.has(openTaskId)}
          assignees={assignees}
          onSave={(patch) => onSave(openTaskId, patch)}
          onDelete={() => {
            fx.rippleAtTaskNow(openTaskId, 'danger', 1);
            board.deleteTask(openTaskId);
            openTask(null);
          }}
          onClose={() => openTask(null)}
        />
      )}

      {creating && (
        <TaskDrawer
          mode="create"
          defaults={{ title: '', description: '', priority: 'medium', assignee: '', status: creating }}
          assignees={assignees}
          onCreate={(fields) => {
            const id = board.createTask(fields, endOf(fields.status));
            fx.rippleAtTask(id, statusColor(fields.status), 1);
            setCreating(null);
          }}
          onClose={() => setCreating(null)}
        />
      )}

      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}

/** Light/dark switch. Follows the system until clicked, then remembers the choice. */
function ThemeSwitch() {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={label}
      className={`theme-switch${dark ? ' is-dark' : ''}`}
      onClick={toggle}
    >
      <svg className="theme-switch__icon theme-switch__icon--sun" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="3.6" fill="currentColor" />
        <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M10 1.8v2M10 16.2v2M1.8 10h2M16.2 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4" />
        </g>
      </svg>
      <svg className="theme-switch__icon theme-switch__icon--moon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M16.5 12.6A7 7 0 0 1 7.4 3.5a7 7 0 1 0 9.1 9.1Z" fill="currentColor" />
      </svg>
      <span className="theme-switch__knob" aria-hidden="true" />
    </button>
  );
}

const formatCount = new Intl.NumberFormat('en-IN');

/** Small "who's here" section: people online now, plus distinct visitors in total and today. */
function VisitorStrip({ online, stats }: { online: number | null; stats: VisitorStats | null }) {
  const show = (n: number | null | undefined) => (n == null ? '–' : formatCount.format(n));
  return (
    <footer className="visitors" aria-label="Visitors">
      <div className="visitors__item visitors__item--live">
        <span className="visitors__dot" aria-hidden="true" />
        <strong>{show(online)}</strong>
        <span>online now</span>
      </div>
      <div className="visitors__item">
        <strong>{show(stats?.todayVisitors)}</strong>
        <span>visitors today</span>
      </div>
      <div className="visitors__item">
        <strong>{show(stats?.totalVisitors)}</strong>
        <span>visitors in total</span>
      </div>
    </footer>
  );
}

function ConnectionPill({ state, viewers }: { state: ConnectionState; viewers: number }) {
  const label = state === 'live' ? 'Live' : state === 'connecting' ? 'Connecting' : 'Reconnecting';
  return (
    <div className={`presence presence--${state}`} aria-live="polite">
      <span className="presence__dot" aria-hidden="true" />
      <span className="presence__label">{label}</span>
      {state === 'live' && (
        <span className="presence__viewers">{viewers === 1 ? 'Only you here' : `${viewers} people here`}</span>
      )}
    </div>
  );
}

/** Lets a reviewer force API failures or latency to watch optimistic updates roll back. */
function SimulationMenu() {
  const [fail, setFail] = useState(simulation.fail);
  const [slow, setSlow] = useState(simulation.slow);
  const on = fail || slow;
  return (
    <details className={`sim${on ? ' is-on' : ''}`}>
      <summary className="btn btn--ghost">{on ? 'Test mode on' : 'Test failures'}</summary>
      <div className="sim__panel">
        <p className="sim__intro">Make the API misbehave to see changes roll back.</p>
        <label className="toggle">
          <input
            type="checkbox"
            checked={fail}
            onChange={(e) => {
              simulation.fail = e.target.checked;
              setFail(e.target.checked);
            }}
          />
          <span>
            <strong>Fail every save</strong>
            <small>Moves, edits and deletes are rejected by the server.</small>
          </span>
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={slow}
            onChange={(e) => {
              simulation.slow = e.target.checked;
              setSlow(e.target.checked);
            }}
          />
          <span>
            <strong>Slow responses</strong>
            <small>Adds 1.5 seconds to each request.</small>
          </span>
        </label>
      </div>
    </details>
  );
}

function BoardSkeleton() {
  return (
    <div className="board" aria-busy="true" aria-label="Loading board">
      {COLUMNS.map((c, i) => (
        <section key={c.id} className={`column column--${c.id}`}>
          <header className="column__head">
            <h2>{c.title}</h2>
          </header>
          <div className="column__body">
            {Array.from({ length: 3 - (i % 2) }, (_, j) => (
              <div key={j} className="skeleton" />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
