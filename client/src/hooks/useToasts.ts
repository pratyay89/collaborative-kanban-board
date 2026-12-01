import { useCallback, useMemo, useRef, useState } from 'react';

export type Toast = {
  id: number;
  kind: 'error' | 'info';
  message: string;
  action?: { label: string; run: () => void };
};

const MAX_TOASTS = 4;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      const id = nextId.current++;
      setToasts((list) => [...list, { ...toast, id }].slice(-MAX_TOASTS));
      window.setTimeout(() => dismiss(id), toast.kind === 'error' ? 8000 : 4000);
    },
    [dismiss],
  );

  const notify = useMemo(
    () => ({
      error: (message: string, retry?: () => void) =>
        push({ kind: 'error', message: message.trim(), action: retry ? { label: 'Retry', run: retry } : undefined }),
      info: (message: string) => push({ kind: 'info', message }),
    }),
    [push],
  );

  return { toasts, dismiss, notify };
}
