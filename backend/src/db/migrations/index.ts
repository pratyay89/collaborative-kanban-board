/**
 * Ordered, append-only list of schema migrations. Never edit a migration that has
 * shipped: add a new one. Applied ids are recorded in the schema_migrations table.
 */
export type Migration = { id: string; up: string };

export const migrations: Migration[] = [
  {
    id: '001_create_tasks',
    up: `
      CREATE TABLE IF NOT EXISTS tasks (
        id          uuid PRIMARY KEY,
        title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
        description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000),
        priority    text NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
        assignee    text NOT NULL DEFAULT '' CHECK (char_length(assignee) <= 80),
        status      text NOT NULL CHECK (status IN ('backlog', 'todo', 'in_progress', 'done')),
        position    double precision NOT NULL,
        version     integer NOT NULL DEFAULT 1,
        created_at  timestamptz NOT NULL DEFAULT now(),
        updated_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS tasks_status_position_idx ON tasks (status, position, id);
    `,
  },
  {
    // Anonymous visitor counter: one row per browser (a random id kept in localStorage).
    // No IP addresses or personal data are stored.
    id: '002_create_visitors',
    up: `
      CREATE TABLE IF NOT EXISTS visitors (
        id         uuid PRIMARY KEY,
        first_seen timestamptz NOT NULL DEFAULT now(),
        last_seen  timestamptz NOT NULL DEFAULT now(),
        visits     integer NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS visitors_last_seen_idx ON visitors (last_seen);
    `,
  },
];
