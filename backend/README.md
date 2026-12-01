# Kanban board: backend

The API for the collaborative Kanban board: a REST API for tasks plus a Server-Sent Events stream of changes, built with Node.js, Express 5, TypeScript and PostgreSQL. It is a standalone project with its own `package.json`, lockfile, Dockerfile and Render Blueprint.

## Run locally

You need Node.js 20.12 or newer and a PostgreSQL database. There are three ways to get one:

```bash
cd backend
npm install
cp .env.example .env            # then edit DATABASE_URL if needed

# Option A: Postgres you already have
createdb kanban

# Option B: Docker
docker compose up -d db

# Option C: no install at all (embedded Postgres via PGlite, for a quick try-out only)
npm run db:local                # in its own terminal; data is kept in .pgdata/

npm run dev                     # http://localhost:4000, restarts on file changes
```

On startup the server applies pending migrations and adds demo tasks if the board is empty. Then start the frontend (`cd ../frontend && npm run dev`) and open http://localhost:5173 in two windows.

> With option C, real-time events use in-process delivery, because PGlite doesn't pass `NOTIFY` between connections (the server detects this and logs it). Use real Postgres for anything beyond a quick look.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start with auto-reload (tsx) |
| `npm run build` / `npm start` | Compile to `dist/` and run it |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Add demo tasks if the board is empty |
| `npm run db:reset` | Drop, migrate and seed. Refuses when `NODE_ENV=production` |
| `npm run test:unit` | HTTP layer, validation, config and SSE tests. No database needed |
| `npm run test:integration` | Full API against Postgres. Needs `TEST_DATABASE_URL`, and **wipes that database** |
| `npm run typecheck` | Type-check source and tests |

## Configuration

Every variable is optional. All of them are validated at startup, and one bad value stops the server with a message that names it. See [`.env.example`](.env.example).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP port |
| `DATABASE_URL` | local `kanban` db | Postgres connection string. TLS is turned on automatically for public hosts |
| `DATABASE_SSL` | auto | Force TLS on or off |
| `DATABASE_POOL_MAX` | `10` | Pool size |
| `DATABASE_LISTEN_URL` | `DATABASE_URL` | Direct (non-pooled) URL for `LISTEN` when `DATABASE_URL` goes through PgBouncer |
| `AUTO_MIGRATE` / `SEED` | `true` | Migrate on startup / seed demo tasks if the board is empty |
| `CORS_ORIGIN` | none | Frontend origins allowed to call the API (comma list or `*`) |
| `PG_LISTEN` | `auto` | Use Postgres `LISTEN/NOTIFY` for events: `auto`, `on` (required) or `off` |
| `FAILURE_RATE` | `0` | Share of API requests (0 to 1) that fail with 503, to exercise the frontend's rollback |
| `ALLOW_CHAOS` | `true` | Let clients force failures and latency with `X-Simulate-*` headers |
| `RATE_LIMIT_PER_MINUTE` | `600` | Per-IP limit. `0` turns it off |
| `STATS_TIMEZONE` | `Asia/Kolkata` | Time zone that decides when "visitors today" resets |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent`. Logs are JSON when `NODE_ENV=production` |

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/board` | `{ columns: [{ id, title, tasks }] }`: Backlog, Todo, In Progress, Done, each sorted by position |
| POST | `/api/tasks` | `title` is required. Optional: `id` (UUID), `description`, `priority`, `assignee`, `status`, `position`. Returns 201, or 200 if that `id` already exists |
| PATCH | `/api/tasks/:id` | Any non-empty subset of `title`, `description`, `priority`, `assignee`, `status`, `position` |
| DELETE | `/api/tasks/:id` | 204, or 404 if it's already gone |
| GET | `/api/events` | SSE: `ready`, `presence`, `stats`, `resync`, `task.created`, `task.updated`, `task.deleted` |
| POST | `/api/visits` | Body `{ visitorId }` (a UUID the browser keeps in localStorage). Records a visit; returns `{ totalVisitors, todayVisitors, online }` |
| GET | `/api/stats` | Same numbers without recording a visit |
| GET | `/api/health` | Database and event status, for platform health checks |

- Tasks follow the brief's `Task` shape, plus `version`, which goes up by one on every write.
- Errors are always JSON: `{ "error": "message", "details"?: [...] }`.
- Send `X-Client-Id` on writes (or `?clientId=` on the stream). Each event includes the `clientId` that caused it, so a tab can tell its own changes from other people's.

## Architecture

```
src/
  server.ts            process lifecycle: load config, start, graceful shutdown
  container.ts         wires concrete dependencies together (the only place that does)
  app.ts               Express app: middleware order and route mounting, no I/O
  config/              .env loading and zod-validated configuration
  db/                  pool, transaction runner, migrations, seed, CLI
  events/              SSE hub, Postgres LISTEN client, event bus, /events route
  http/middleware/     cors, client id, validation, chaos, rate limit, logging, errors
  modules/
    tasks/             constants, types, schema, mapper, repository, service, controller, routes
    board/             GET /board (groups tasks by column)
    health/            GET /health
    visitors/          anonymous visitor counter: POST /visits, GET /stats
  utils/               HttpError, logger
```

**Layers.** A request flows routes → validation middleware → controller → service → repository → Postgres.

- The **repository** contains only SQL. Every method takes the connection to use.
- The **service** holds the rules: transactions, appending to a column, renumbering crowded positions, which events to emit.
- The **controller** maps HTTP to service calls.
- Each layer receives its dependencies as arguments, so `createApp()` can run on in-memory services, and the unit tests do exactly that.

**Writes and events are atomic.** Each write runs in one transaction through the transaction runner (`db/unit-of-work.ts`). The service calls `emit(event)`, and the event bus delivers the event only if the transaction commits:

- With `LISTEN/NOTIFY`, events are sent with `pg_notify` inside the transaction. Postgres delivers them on commit, in commit order, to every server instance, so the API can scale horizontally.
- Without it, they're broadcast in-process after `COMMIT`.

At startup the listener sends itself a test notification. If it never arrives (some poolers and embedded databases accept `LISTEN` but drop notifications), the server falls back instead of silently losing events. If the `LISTEN` connection drops later, it reconnects and tells clients to `resync`.

**Positions are fractional numbers**, so a drag writes a single row. When two neighbours get closer than 1e-6, the service renumbers that column in the same transaction (under an advisory lock) and broadcasts the moved tasks.

**Visitor counter.** Each browser keeps a random id in localStorage and posts it once per page load. The `visitors` table stores only that id and timestamps: no IP addresses or personal data. When the totals change, a `stats` event pushes them to everyone viewing. "Online now" is the number of open event streams. Counts are cached for 5 seconds so busy page loads stay cheap.

**Idempotent creates.** The frontend generates task ids, so a retried POST returns the existing task instead of making a duplicate.

## Deploy

**Render (Blueprint):** New → Blueprint → pick the repo and use `backend/render.yaml`. It creates a free Postgres database and the API. Set `CORS_ORIGIN` to your frontend URL when prompted. Health checks use `/api/health`.

**Any container host:** `docker build -t kanban-api .`, then run it with `DATABASE_URL` and `CORS_ORIGIN` set.

**Managed Postgres (Neon, Supabase, Railway):** paste the connection string into `DATABASE_URL`. TLS is detected automatically. If the URL goes through a transaction pooler, set `DATABASE_LISTEN_URL` to the direct URL to keep cross-instance events.

Then deploy the frontend with `VITE_API_URL` set to this API's URL (see [`../frontend/README.md`](../frontend/README.md)).
