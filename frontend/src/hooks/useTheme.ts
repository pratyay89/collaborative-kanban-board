import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

/** localStorage key. Also read by the inline script in index.html, before first paint. */
export const THEME_KEY = 'kanban.theme';
/** Fired on window whenever the theme changes, so non-React code (the canvas) can follow. */
export const THEME_EVENT = 'kanban:themechange';

const systemQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

/** The theme actually shown: an explicit choice (data-theme) wins over the system setting. */
export function currentTheme(): Theme {
  const chosen = document.documentElement.dataset.theme;
  if (chosen === 'light' || chosen === 'dark') return chosen;
  return systemQuery().matches ? 'dark' : 'light';
}

/**
 * Light/dark switch. Follows the system until the user picks one, then remembers the
 * choice in this browser.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(currentTheme);

  useEffect(() => {
    // While no explicit choice is saved, follow system changes live.
    const query = systemQuery();
    const onSystem = () => {
      if (!document.documentElement.dataset.theme) {
        setThemeState(currentTheme());
        window.dispatchEvent(new Event(THEME_EVENT));
      }
    };
    query.addEventListener('change', onSystem);
    return () => query.removeEventListener('change', onSystem);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* storage blocked: the choice lasts for this page only */
    }
    setThemeState(next);
    window.dispatchEvent(new Event(THEME_EVENT));
  }, []);

  const toggle = useCallback(() => setTheme(currentTheme() === 'dark' ? 'light' : 'dark'), [setTheme]);

  return { theme, toggle };
}
