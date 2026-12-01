# Collaborative Kanban Board

A real-time Kanban board. Several people can edit the same board at once. Changes from others show up without a page reload.

**Live demo:** https://kanbanboard4fetsusanskriti.onrender.com (API: https://kanban-api-865m.onrender.com/api/health). Hosted on Render free tier, so the first load after idle can take ~50 s while the API wakes up.

**Stack:** React 19 + TypeScript (Vite), Node.js + Express 5 + TypeScript, PostgreSQL. Real-time updates use Server-Sent Events.

![Board](docs/board.png)

## Run it locally

You need Node.js 20+ and PostgreSQL 13+.

```bash
# 1. Create a database
createdb kanban

# 2. Install dependencies (npm workspaces: server + client)
npm install

# 3. Start the API (port 4000) and the React dev server (port 5173)
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/kanban
npm run dev --workspace server
npm run dev --workspace client     # in a second terminal
```

Open http://localhost:5173 in two browser windows to see real-time sync. The schema is created on startup and demo tasks are added when the board is empty.

Production build (one Node process serves the API and the built React app):

```bash
npm run build
DATABASE_URL=... npm start          # http://localhost:4000
```

Tests:

```bash
npm test --workspace client                                            # state, ordering and filter logic
TEST_DATABASE_URL=postgres://.../kanban_test npm test --workspace server  # API + event stream against real Postgres
```

Environment variables are listed in [`.env.example`](.env.example).

## Deploy

- **Render:** `render.yaml` is a Blueprint. In Render, choose New, then Blueprint, and pick this repo. It creates a free PostgreSQL database and a web service.
- **Any container host:** use the `Dockerfile` and set `DATABASE_URL`.
- **Separate backend + frontend (recommended):** [`backend/`](backend/) is the standalone, modular API (Render Blueprint in `backend/render.yaml`, or its Dockerfile). [`frontend/`](frontend/) is the standalone React app. Deploy the backend first, set `CORS_ORIGIN` on it to the frontend URL, then deploy the frontend with `VITE_API_URL` pointing at the backend. Each folder's README has the steps.
- **Separate frontend (Vercel / Netlify):** [`frontend/`](frontend/) is a standalone copy of the React app that calls the API through `VITE_API_URL`. Deploy the backend as above and set `CORS_ORIGIN` on it to the frontend's URL. Then deploy `frontend/` as a static site. Steps are in [`frontend/README.md`](frontend/README.md).

## API

| Method | Path             | Notes |
| ------ | ---------------- | ----- |
| GET    | `/api/board`     | `{ columns: [{ id, title, tasks: Task[] }] }`, tasks sorted by position |
| POST   | `/api/tasks`     | Body: `title`, optional `id`, `description`, `priority`, `assignee`, `status`, `position`. Returns 201 (or 200 if that `id` already exists) |
| PATCH  | `/api/tasks/:id` | Any subset of `title`, `description`, `priority`, `assignee`, `status`, `position` |
| DELETE | `/api/tasks/:id` | 204, or 404 if already gone |
| GET    | `/api/events`    | SSE stream: `task.created`, `task.updated`, `task.deleted`, plus `ready`, `presence`, `resync` |

The `Task` shape matches the brief, plus one extra field: `version`, a number that goes up by one on every change. Status values are `backlog`, `todo`, `in_progress` and `done`.

Every request may carry an `X-Client-Id` header. Events include the `clientId` of the tab that caused them.

**Simulated failures.** Set `FAILURE_RATE` (for example `0.05`) and that share of API calls returns 503. The deployed app uses 5%. The "Test failures" menu in the header can also make every save fail, or add 1.5 s of latency, for that browser tab only.

## What is complete

All seven requirements in the brief:

1. **Board:** fetch, group by status, create (header button, `n` key, or "Add task" in a column), edit, delete.
2. **Drag and drop:** between columns and within a column, with mouse, touch or keyboard (focus a card, press Space, use the arrow keys, press Space again). Status and position are saved through the API.
3. **Search and filters:** title search, priority (multi-select) and assignee (including "Unassigned"). They combine. Matches are highlighted.
4. **Task details:** a drawer to view and edit title, description, priority, assignee and status, and to delete.
5. **Optimistic updates:** every change shows at once. If the API fails, only that change is undone and a toast explains it, with a Retry button.
6. **Real-time collaboration:** an SSE stream applies other users' creates, updates and deletes live. Cards changed by someone else are briefly highlighted. The header shows the connection state and how many people are viewing.
7. **URL state:** `?q=…&priority=high,medium&assignee=Manab&task=<id>`. A refresh or a shared link restores the search, the filters and the open task.

Also included: a live visitor counter (people online now, visitors today and in total), idempotent creates, server-side validation, rate limiting, security headers, reconnect with resync, dark mode, a mobile layout, and tests.

**Interactive background.** Behind the board is a field of dots that reacts to what happens:

- Dots swell and move away from the cursor. A soft glow follows it, tinted with the colour of the column you are over.
- The glow grows while you drag a card. Dropping it sends a ripple in the new column's colour.
- When someone else changes a task, a ripple spreads from that card. A deleted or rolled-back change ripples in red.
- Clicking empty space sends a small ripple.

It is drawn on one canvas and only animates while something moves, so it costs nothing when idle. It stays still for users who turn on "reduce motion".

## What is not done

- No login. Anyone with the link can edit, and there are no per-user names on changes.
- A single board. The data model has no boards or projects table.
- Conflicts are resolved per field, last write wins on the server. There is no merge of two people typing in the same description at the same moment. The drawer warns you instead (see below).
- No undo history and no activity log.
- Positions are fractional numbers rather than string keys. The server renumbers a column when two positions get too close, so this has not been a problem in practice.

## How optimistic updates and rollback work

The client keeps two layers of state (`client/src/state/boardState.ts`):

- **Confirmed state:** what the server last said about each task. It is filled by the initial fetch, by API responses and by real-time events.
- **Pending mutations:** a list of local changes still in flight, in order. Each one is a create, a field-level patch, or a delete.

The board shows the confirmed state with the pending list replayed on top. A change is added to the list and shows instantly. When the server answers:

- **Success:** the mutation leaves the list and the server's copy of the task is stored.
- **Failure:** the mutation leaves the list. That is the rollback. Because we never restore an old snapshot, edits from other people that arrived during the request stay on the board. Other pending changes stay too.

Some details:

- **Requests for the same task go one at a time.** If you drag a card twice quickly, the second request waits for the first. The server always applies your moves in the order you made them.
- **New tasks get their id in the browser** (a UUID). The optimistic card and the saved card are the same object, so nothing jumps or re-renders. Retrying a create is safe because the server ignores a repeated id.
- **A move writes one row.** The new position is the midpoint between the two neighbours. If gaps get too small, the server renumbers that column in the same transaction and broadcasts the result.
- **404 on update** means someone else deleted the task. The card is removed and a message says so.

## How real-time events avoid overwriting local changes

1. **Versions.** Every task has a `version` that the database increments on each write. The client ignores any event or response whose version is not newer than what it already has. So a slow response cannot undo a newer event, and duplicates do nothing.
2. **Pending changes stay on top.** Events update the confirmed layer only. If you are in the middle of saving a field, your value keeps showing until the server answers. After that the server's order decides.
3. **Field-level patches.** A drag sends only `status` and `position`. A drawer save sends only the fields you changed. Someone else editing the description while you move the card does not conflict.
4. **The drawer keeps your draft.** Fields you have not touched update live. Fields you are editing are never replaced by incoming events. If someone else changes a field you are editing, the drawer flags it: "Changed by someone else to X", with a "Use their version" button. If the task is deleted while open, the drawer says so.
5. **Deleted ids are remembered.** A late update for a deleted task cannot bring it back. UUIDs are never reused, so this is safe.
6. **No gaps on (re)connect.** The client subscribes to the stream first, waits for the `ready` event, then fetches the board. Events that arrive during the fetch are queued and applied after it, with the version check. This runs again after every reconnect, so nothing is missed while offline.

On the server, events are sent with Postgres `NOTIFY` inside the same transaction as the write. They are delivered only if the write commits, in commit order, and to every server instance. That lets the API scale to more than one instance. If `LISTEN` is not available (for example behind a transaction pooler), the server falls back to in-process delivery.

## Project layout

```
backend/  Standalone, layered API (routes → controller → service → repository), Postgres, SSE
frontend/ Standalone React app for a separate static deploy (same code as client/, API URL configurable)
client/   React app (Vite), served by the API in the single-origin deploy
  src/state/boardState.ts   confirmed + pending state, the core of the sync logic
  src/state/useBoard.ts     API calls, per-task queues, SSE connection and resync
  src/hooks/useUrlState.ts  filters and open task in the query string
  src/components/           Board columns, cards, toolbar, drawer, toasts
  src/components/InteractiveBackground.tsx   the reactive dot field
  src/lib/fx.ts             small event bus that board actions use to trigger ripples
server/   Express API
  src/tasks.ts              validation, queries, fractional positions, rebalancing
  src/events.ts             SSE hub, LISTEN/NOTIFY fan-out, transactional emit
  src/db.ts                 pool, schema, seed data
```
