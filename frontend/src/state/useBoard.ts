import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { apiUrl } from '../api/base';
import { ApiError, api, getBoardWithRetry } from '../api/client';
import { fx } from '../lib/fx';
import { CLIENT_ID, uuid } from '../lib/id';
import { POSITION_STEP } from '../lib/position';
import { getVisitorId } from '../lib/visitor';
import type { BoardResponse, EditableFields, StreamMessage, Task, TaskEvent, TaskPatch, VisitorStats } from '../types';
import { boardReducer, initialBoardState, selectPendingIds, selectVisibleTasks } from './boardState';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting';
export type LoadState = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string };

export type Notify = {
  error: (message: string, retry?: () => void) => void;
  info: (message: string) => void;
};

const FLASH_MS = 1600;

function flatten(board: BoardResponse): Task[] {
  return board.columns.flatMap((c) => c.tasks);
}

function describe(patch: TaskPatch): string {
  const keys = Object.keys(patch);
  if (keys.length === 2 && 'status' in patch && 'position' in patch) return 'move';
  if (keys.length === 1 && 'position' in patch) return 'reorder';
  return 'update';
}

export function useBoard(notify: Notify) {
  const [state, dispatch] = useReducer(boardReducer, initialBoardState);
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [viewers, setViewers] = useState(1);
  const [visitors, setVisitors] = useState<VisitorStats | null>(null);
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(new Set());

  const visible = useMemo(() => selectVisibleTasks(state), [state]);
  const pendingIds = useMemo(() => selectPendingIds(state), [state]);

  // Latest values for async callbacks.
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const resyncRef = useRef<() => Promise<void>>(async () => undefined);

  const flashTimers = useRef(new Map<string, number>());
  const flash = useCallback((id: string) => {
    setFlashing((prev) => new Set(prev).add(id));
    window.clearTimeout(flashTimers.current.get(id));
    flashTimers.current.set(
      id,
      window.setTimeout(() => {
        flashTimers.current.delete(id);
        setFlashing((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, FLASH_MS),
    );
  }, []);

  // ---- Real-time stream -------------------------------------------------
  useEffect(() => {
    let disposed = false;
    let source: EventSource | null = null;
    let reconnectTimer: number | undefined;
    let reconnectDelay = 1000;
    let loadedOnce = false;
    // While a snapshot is loading, events are queued and replayed after it, so an
    // event that happens during the fetch is never lost or applied out of order.
    let buffer: TaskEvent[] | null = null;
    let snapshotSeq = 0;

    const applyEvent = (event: TaskEvent) => {
      const fromOthers = event.clientId !== CLIENT_ID;
      if (event.type === 'task.deleted') {
        if (fromOthers) fx.rippleAtTaskNow(event.id, 'danger', 0.9);
        dispatch({ type: 'remote/delete', id: event.id });
      } else {
        dispatch({ type: 'remote/upsert', task: event.task });
        if (fromOthers) {
          flash(event.task.id);
          fx.rippleAtTask(event.task.id, 'accent', 0.9);
        }
      }
    };

    const resync = async () => {
      const seq = ++snapshotSeq;
      buffer ??= [];
      try {
        const board = await getBoardWithRetry();
        if (disposed || seq !== snapshotSeq) return;
        dispatch({ type: 'snapshot', tasks: flatten(board) });
        loadedOnce = true;
        setLoad({ status: 'ready' });
      } catch (err) {
        if (disposed || seq !== snapshotSeq) return;
        const message = err instanceof Error ? err.message : 'Could not load the board.';
        if (loadedOnce) notifyRef.current.error(`Could not refresh the board. ${message}`);
        else setLoad({ status: 'error', message });
      }
      const queued = buffer ?? [];
      buffer = null;
      queued.forEach(applyEvent);
    };
    resyncRef.current = resync;

    const connect = () => {
      if (disposed) return;
      source = new EventSource(apiUrl(`/api/events?clientId=${encodeURIComponent(CLIENT_ID)}`));
      source.onmessage = (e: MessageEvent<string>) => {
        let msg: StreamMessage;
        try {
          msg = JSON.parse(e.data) as StreamMessage;
        } catch {
          return;
        }
        switch (msg.type) {
          case 'ready':
            // Subscribed: now (re)load the board so nothing between the two is missed.
            reconnectDelay = 1000;
            setConnection('live');
            void resync();
            return;
          case 'presence':
            setViewers(Math.max(1, msg.count));
            return;
          case 'stats':
            setVisitors({ totalVisitors: msg.totalVisitors, todayVisitors: msg.todayVisitors });
            return;
          case 'resync':
            void resync();
            return;
          default:
            if (buffer) buffer.push(msg);
            else applyEvent(msg);
        }
      };
      source.onerror = () => {
        if (disposed || !source) return;
        setConnection('reconnecting');
        if (source.readyState === EventSource.CLOSED) {
          // The browser gave up (e.g. a 502 during a deploy). Retry with backoff.
          source = null;
          reconnectTimer = window.setTimeout(connect, reconnectDelay);
          reconnectDelay = Math.min(reconnectDelay * 2, 15_000);
        }
      };
    };

    connect();
    // If the stream is blocked (some proxies), still show the board.
    const fallback = window.setTimeout(() => {
      if (!loadedOnce) void resync();
    }, 3000);

    return () => {
      disposed = true;
      window.clearTimeout(fallback);
      window.clearTimeout(reconnectTimer);
      source?.close();
    };
  }, [flash]);

  useEffect(() => {
    const timers = flashTimers.current;
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  // ---- Visitor counter: count this visit once per page load ------------
  // Later changes from other visitors arrive as `stats` events on the stream.
  useEffect(() => {
    let cancelled = false;
    const visitorId = getVisitorId();
    void (async () => {
      for (let attempt = 0; attempt < 4 && !cancelled; attempt++) {
        try {
          const stats = await api.recordVisit(visitorId);
          if (!cancelled) setVisitors({ totalVisitors: stats.totalVisitors, todayVisitors: stats.todayVisitors });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- Mutations --------------------------------------------------------
  // Requests for the same task are sent one at a time so the server applies them in
  // the order the user made them (a later drag can never be overtaken by an earlier one).
  const queues = useRef(new Map<string, Promise<unknown>>());
  // Tasks whose optimistic create failed: follow-up edits queued behind it are dropped quietly.
  const failedCreates = useRef(new Set<string>());
  const enqueue = useCallback(<T>(taskId: string, run: () => Promise<T>): Promise<T> => {
    const previous = queues.current.get(taskId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(run);
    queues.current.set(taskId, next);
    void next
      .finally(() => {
        if (queues.current.get(taskId) === next) queues.current.delete(taskId);
      })
      .catch(() => undefined);
    return next;
  }, []);

  const createTask = useCallback(
    (fields: EditableFields, position?: number): string => {
      const column = Object.values(visibleRef.current).filter((t) => t.status === fields.status);
      const pos = position ?? column.reduce((max, t) => Math.max(max, t.position), 0) + POSITION_STEP;
      const task: Task = { ...fields, id: uuid(), position: pos, updatedAt: new Date().toISOString(), version: 0 };
      const mutationId = uuid();
      dispatch({ type: 'mutation/start', mutation: { id: mutationId, kind: 'create', task } });
      void enqueue(task.id, async () => {
        try {
          const saved = await api.createTask({ ...fields, id: task.id, position: pos });
          dispatch({ type: 'mutation/success', mutationId, task: saved });
        } catch (err) {
          dispatch({ type: 'mutation/failure', mutationId });
          failedCreates.current.add(task.id);
          const reason = err instanceof Error ? err.message : '';
          notifyRef.current.error(`Couldn't create "${fields.title}". ${reason}`, () => createTask(fields, position));
        }
      });
      return task.id;
    },
    [enqueue],
  );

  const updateTask = useCallback(
    (id: string, patch: TaskPatch) => {
      const current = visibleRef.current[id];
      if (!current || Object.keys(patch).length === 0) return;
      const mutationId = uuid();
      dispatch({ type: 'mutation/start', mutation: { id: mutationId, kind: 'update', taskId: id, patch } });
      void enqueue(id, async () => {
        try {
          const saved = await api.updateTask(id, patch);
          dispatch({ type: 'mutation/success', mutationId, task: saved });
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            dispatch({ type: 'mutation/failure', mutationId, goneId: id });
            if (!failedCreates.current.has(id))
              notifyRef.current.error(`"${current.title}" was deleted by someone else.`);
            return;
          }
          dispatch({ type: 'mutation/failure', mutationId });
          fx.rippleAtTask(id, 'danger', 0.8);
          const reason = err instanceof Error ? err.message : '';
          notifyRef.current.error(
            `Couldn't ${describe(patch)} "${current.title}". The change was undone. ${reason}`,
            () => updateTask(id, patch),
          );
        }
      });
    },
    [enqueue],
  );

  const deleteTask = useCallback(
    (id: string) => {
      const current = visibleRef.current[id];
      if (!current) return;
      const mutationId = uuid();
      dispatch({ type: 'mutation/start', mutation: { id: mutationId, kind: 'delete', taskId: id } });
      void enqueue(id, async () => {
        try {
          await api.deleteTask(id);
          dispatch({ type: 'mutation/success', mutationId, deletedId: id });
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            dispatch({ type: 'mutation/success', mutationId, deletedId: id }); // already gone
            return;
          }
          dispatch({ type: 'mutation/failure', mutationId });
          fx.rippleAtTask(id, 'danger', 0.8);
          const reason = err instanceof Error ? err.message : '';
          notifyRef.current.error(`Couldn't delete "${current.title}". It's back on the board. ${reason}`, () =>
            deleteTask(id),
          );
        }
      });
    },
    [enqueue],
  );

  const reload = useCallback(() => {
    setLoad({ status: 'loading' });
    void resyncRef.current();
  }, []);

  return {
    tasks: visible,
    pendingIds,
    flashing,
    load,
    connection,
    viewers,
    visitors,
    createTask,
    updateTask,
    deleteTask,
    reload,
  };
}
