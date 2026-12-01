/**
 * Tiny event bus between board actions and the interactive background.
 * Colors are tokens resolved from CSS variables, so they follow light/dark mode.
 */
export type FxColor = 'backlog' | 'todo' | 'in_progress' | 'done' | 'accent' | 'danger';

export type FxEvent =
  { kind: 'ripple'; x: number; y: number; color: FxColor; strength: number } | { kind: 'drag'; active: boolean };

type Listener = (event: FxEvent) => void;
const listeners = new Set<Listener>();

function emit(event: FxEvent) {
  listeners.forEach((l) => l(event));
}

function taskElement(id: string): Element | null {
  return document.querySelector(`[data-task-id="${CSS.escape(id)}"]`);
}

function rippleAt(el: Element | null, color: FxColor, strength: number) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.bottom < 0 || r.top > window.innerHeight) return;
  emit({ kind: 'ripple', x: r.left + r.width / 2, y: r.top + r.height / 2, color, strength });
}

export function statusColor(status: string): FxColor {
  return status === 'todo' || status === 'in_progress' || status === 'done' ? status : 'backlog';
}

export const fx = {
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  ripple(x: number, y: number, color: FxColor = 'accent', strength = 1) {
    emit({ kind: 'ripple', x, y, color, strength });
  },
  /** Ripple from a card once React has rendered it in its new place. */
  rippleAtTask(id: string, color: FxColor, strength = 1) {
    requestAnimationFrame(() => requestAnimationFrame(() => rippleAt(taskElement(id), color, strength)));
  },
  /** Ripple from a card right now (e.g. just before it is removed). */
  rippleAtTaskNow(id: string, color: FxColor, strength = 1) {
    rippleAt(taskElement(id), color, strength);
  },
  dragging(active: boolean) {
    emit({ kind: 'drag', active });
  },
};
