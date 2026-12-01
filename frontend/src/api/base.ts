/**
 * Where the API lives.
 *
 * - Empty (default): same origin. In dev, Vite proxies `/api` to the backend.
 * - Set `VITE_API_URL` at build time (e.g. https://kanban-api.onrender.com) when the
 *   frontend is deployed separately from the backend.
 */
export const API_BASE = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');

export const apiUrl = (path: string): string => `${API_BASE}${path}`;
