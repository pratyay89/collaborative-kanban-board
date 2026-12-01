import { useCallback, useEffect, useState } from 'react';
import { parseFilters, writeFilters, type Filters } from '../lib/filters';

function readTaskParam(): string | null {
  return new URLSearchParams(window.location.search).get('task');
}

function replaceSearch(search: string) {
  const url = `${window.location.pathname}${search}${window.location.hash}`;
  if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, '', url);
  }
}

/**
 * Search text, filters and the open task live in the query string
 * (?q=login&priority=high,medium&assignee=Meera&task=<id>), so a refresh or a
 * shared link restores the same view.
 */
export function useUrlState() {
  const [filters, setFiltersState] = useState<Filters>(() => parseFilters(window.location.search));
  const [openTaskId, setOpenTaskId] = useState<string | null>(readTaskParam);

  useEffect(() => {
    const onPop = () => {
      setFiltersState(parseFilters(window.location.search));
      setOpenTaskId(readTaskParam());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const setFilters = useCallback((update: Partial<Filters> | ((prev: Filters) => Filters)) => {
    setFiltersState((prev) => {
      const next = typeof update === 'function' ? update(prev) : { ...prev, ...update };
      replaceSearch(writeFilters(window.location.search, next));
      return next;
    });
  }, []);

  const openTask = useCallback((id: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (id) params.set('task', id);
    else params.delete('task');
    const s = params.toString();
    replaceSearch(s ? `?${s}` : '');
    setOpenTaskId(id);
  }, []);

  return { filters, setFilters, openTaskId, openTask };
}
