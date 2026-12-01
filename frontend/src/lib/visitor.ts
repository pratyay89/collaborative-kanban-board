import { uuid } from './id';

const KEY = 'kanban.visitorId';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Anonymous id for this browser, kept in localStorage so a returning visitor is
 * counted once. Falls back to a per-page id when storage is blocked (private mode).
 */
export function getVisitorId(): string {
  try {
    const existing = localStorage.getItem(KEY);
    if (existing && UUID_RE.test(existing)) return existing;
    const id = uuid();
    localStorage.setItem(KEY, id);
    return id;
  } catch {
    return uuid();
  }
}
