import { CLIENT_ID } from '../lib/id';
import { apiUrl } from './base';
import type { BoardResponse, EditableFields, Task, TaskPatch, VisitorStats } from '../types';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Demo switches that ask the server to fail or slow down requests (see "Test failures" menu). */
export const simulation = { fail: false, slow: false };

const TIMEOUT_MS = 15_000;

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'X-Client-Id': CLIENT_ID, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (simulation.fail && method !== 'GET') headers['X-Simulate-Failure'] = '1';
  if (simulation.slow) headers['X-Simulate-Latency'] = '1500';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(apiUrl(path), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === 'AbortError';
    throw new ApiError(
      0,
      timedOut ? 'The server took too long to respond.' : 'Could not reach the server. Check your connection.',
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    let message = `Request failed (${res.status}).`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export type CreateTaskBody = EditableFields & { id: string; position: number };

export const api = {
  getBoard: () => request<BoardResponse>('GET', '/api/board'),
  createTask: (body: CreateTaskBody) => request<Task>('POST', '/api/tasks', body),
  updateTask: (id: string, patch: TaskPatch) => request<Task>('PATCH', `/api/tasks/${encodeURIComponent(id)}`, patch),
  deleteTask: (id: string) => request<void>('DELETE', `/api/tasks/${encodeURIComponent(id)}`),
  recordVisit: (visitorId: string) =>
    request<VisitorStats & { online: number }>('POST', '/api/visits', { visitorId }),
};

/** GET /api/board with a few quick retries, since the API fails now and then by design. */
export async function getBoardWithRetry(attempts = 4): Promise<BoardResponse> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await api.getBoard();
    } catch (err) {
      lastError = err;
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 429) break;
      await new Promise((r) => setTimeout(r, 300 * 2 ** i));
    }
  }
  throw lastError;
}
