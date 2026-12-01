import { forwardRef, useEffect, useState } from 'react';
import { UNASSIGNED, hasActiveFilters, type Filters } from '../lib/filters';
import { PRIORITIES, type Priority } from '../types';
import { PRIORITY_LABEL, PriorityGlyph } from './bits';

type Props = {
  filters: Filters;
  assignees: string[];
  shown: number;
  total: number;
  onChange: (update: Partial<Filters>) => void;
  onClear: () => void;
};

export const Toolbar = forwardRef<HTMLInputElement, Props>(function Toolbar(
  { filters, assignees, shown, total, onChange, onClear },
  searchRef,
) {
  // Local echo so typing never waits on a re-render of the board.
  const [q, setQ] = useState(filters.q);
  useEffect(() => setQ(filters.q), [filters.q]);

  const togglePriority = (p: Priority) => {
    const set = new Set(filters.priorities);
    if (set.has(p)) set.delete(p);
    else set.add(p);
    onChange({ priorities: PRIORITIES.filter((x) => set.has(x)) });
  };

  const options =
    filters.assignee &&
    filters.assignee !== UNASSIGNED &&
    !assignees.some((a) => a.toLowerCase() === filters.assignee!.toLowerCase())
      ? [...assignees, filters.assignee]
      : assignees;
  const active = hasActiveFilters(filters);

  return (
    <div className="toolbar" role="search">
      <label className="search">
        <span className="sr-only">Search tasks by title</span>
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M12.8 12.8 17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <input
          ref={searchRef}
          type="search"
          value={q}
          placeholder="Search by title"
          onChange={(e) => {
            setQ(e.target.value);
            onChange({ q: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && q) {
              e.stopPropagation();
              setQ('');
              onChange({ q: '' });
            }
          }}
        />
        <kbd aria-hidden="true">/</kbd>
      </label>

      <div className="priority-filter" role="group" aria-label="Filter by priority">
        {PRIORITIES.map((p) => (
          <button
            key={p}
            type="button"
            className="chip"
            aria-pressed={filters.priorities.includes(p)}
            onClick={() => togglePriority(p)}
          >
            <PriorityGlyph priority={p} />
            {PRIORITY_LABEL[p]}
          </button>
        ))}
      </div>

      <label className="select">
        <span className="sr-only">Filter by assignee</span>
        <select value={filters.assignee ?? ''} onChange={(e) => onChange({ assignee: e.target.value || null })}>
          <option value="">Anyone</option>
          <option value={UNASSIGNED}>Unassigned</option>
          {options.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>

      <div className="toolbar__result" aria-live="polite">
        {active ? (
          <>
            <span>
              {shown} of {total} tasks
            </span>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onClear}>
              Clear filters
            </button>
          </>
        ) : (
          <span>{total} tasks</span>
        )}
      </div>
    </div>
  );
});
