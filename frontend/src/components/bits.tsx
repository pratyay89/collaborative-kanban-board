import type { Priority } from '../types';

const PRIORITY_LEVEL: Record<Priority, number> = { low: 1, medium: 2, high: 3 };
export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High' };

/** Three bars, filled up to the priority level: reads at a glance, like signal strength. */
export function PriorityGlyph({ priority, withLabel = false }: { priority: Priority; withLabel?: boolean }) {
  const level = PRIORITY_LEVEL[priority];
  return (
    <span className={`priority priority--${priority}`} title={`${PRIORITY_LABEL[priority]} priority`}>
      <svg viewBox="0 0 14 12" width="14" height="12" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <rect
            key={i}
            x={i * 5}
            y={8 - i * 4}
            width="3.2"
            height={4 + i * 4}
            rx="1"
            className={i < level ? 'priority__bar is-on' : 'priority__bar'}
          />
        ))}
      </svg>
      {withLabel ? (
        <span>{PRIORITY_LABEL[priority]}</span>
      ) : (
        <span className="sr-only">{PRIORITY_LABEL[priority]} priority</span>
      )}
    </span>
  );
}

function hue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export function Avatar({ name, size = 'sm' }: { name: string; size?: 'sm' | 'md' }) {
  if (!name.trim()) {
    return (
      <span className={`avatar avatar--${size} avatar--empty`} title="Unassigned">
        <span className="sr-only">Unassigned</span>
      </span>
    );
  }
  return (
    <span
      className={`avatar avatar--${size}`}
      style={{ '--avatar-hue': hue(name) } as React.CSSProperties}
      title={name}
    >
      <span aria-hidden="true">{initials(name)}</span>
      <span className="sr-only">Assigned to {name}</span>
    </span>
  );
}

/** Marks the part of `text` that matches the search query. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const index = text.toLowerCase().indexOf(q.toLowerCase());
  if (index === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}

export function relativeTime(iso: string, now = Date.now()): string {
  const diff = Math.round((now - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(diff)) return '';
  if (diff < 45) return 'just now';
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (diff < 3600) return rtf.format(-Math.round(diff / 60), 'minute');
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), 'hour');
  return rtf.format(-Math.round(diff / 86400), 'day');
}
