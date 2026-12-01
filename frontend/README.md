# Kanban board: frontend

The React 19 + TypeScript (Vite) app for the collaborative Kanban board. It is a standalone project with its own `package.json` and lockfile. You can run and deploy it on its own and point it at the API with one environment variable.

## Run locally

You need Node.js 20 or newer and the API running. See [`../backend/README.md`](../backend/README.md); by default the API is at `http://localhost:4000`.

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173
```

In development, Vite proxies `/api` to `API_PROXY_TARGET` (default `http://localhost:4000`), so you don't need CORS locally. To use a deployed API instead, create `.env.local`:

```bash
VITE_API_URL=https://your-api.onrender.com
```

Other scripts:

```bash
npm test             # unit tests for state, ordering and filters (Vitest)
npm run typecheck
npm run build        # outputs to dist/
npm run preview      # serves dist/ on http://localhost:4173
```

## Environment variables

| Variable           | When       | Meaning |
| ------------------ | ---------- | ------- |
| `VITE_API_URL`     | build time | Backend origin, for example `https://collaborative-kanban.onrender.com`. Leave it empty when the API is on the same origin. |
| `API_PROXY_TARGET` | dev only   | Where `npm run dev` proxies `/api` when `VITE_API_URL` is empty. |

`VITE_API_URL` is written into the bundle at build time. After you change it, rebuild or redeploy.

## Deploy

**1. Deploy the backend** (`backend/render.yaml` Render Blueprint; see [`../backend/README.md`](../backend/README.md)). On the backend service, set `CORS_ORIGIN` to the frontend URL, for example `https://kanban-board.vercel.app`. You can give several URLs separated by commas.

**2. Deploy this folder.**

- **Vercel:** New Project, pick the repo, set **Root Directory** to `frontend`. Add `VITE_API_URL` and deploy. `vercel.json` already handles SPA routing and asset caching.
- **Netlify:** New site, set **Base directory** to `frontend`, and add `VITE_API_URL`. `netlify.toml` sets the build command and the SPA fallback.
- **Cloudflare Pages / any static host:** build command `npm run build`, output directory `dist`. `public/_redirects` provides the SPA fallback.

**3. Check it.** Open the site in two windows. The header should say *Live*, and a change in one window should appear in the other.

You can also skip the separate deploy: the backend serves the built app from the same origin when you run `npm run build` at the repo root.

## Code map

```
src/api/base.ts           API origin (VITE_API_URL)
src/api/client.ts         fetch wrapper: timeouts, error messages, X-Client-Id, retry for GET /board
src/state/boardState.ts   confirmed server state + pending optimistic mutations (pure reducer, unit tested)
src/state/useBoard.ts     API calls, per-task request queues, SSE stream, resync on reconnect
src/hooks/useUrlState.ts  search, filters and the open task in the query string
src/lib/filters.ts        search + priority + assignee filtering
src/lib/position.ts       fractional positions for drag-and-drop
src/components/           columns, cards, toolbar, task drawer, toasts, interactive background
```

The root README explains how optimistic updates, rollback and real-time conflict handling work.
