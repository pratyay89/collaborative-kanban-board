import type { Queryable } from '../../db/pool.js';

export type VisitorCounts = { total: number; today: number };

/** SQL for the anonymous visitor counter. */
export const visitorRepository = {
  /**
   * Records a visit. Returns whether this changed the counts: a brand-new visitor,
   * or a returning one seen for the first time today (in `timeZone`).
   */
  async recordVisit(db: Queryable, id: string, timeZone: string): Promise<{ countsChanged: boolean }> {
    const { rows } = await db.query<{ is_new: boolean; was_seen_today: boolean }>(
      `WITH prev AS (SELECT last_seen FROM visitors WHERE id = $1)
       INSERT INTO visitors AS v (id) VALUES ($1)
       ON CONFLICT (id) DO UPDATE SET last_seen = now(), visits = v.visits + 1
       RETURNING
         (SELECT count(*) = 0 FROM prev) AS is_new,
         COALESCE((SELECT last_seen >= date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2 FROM prev), false)
           AS was_seen_today`,
      [id, timeZone],
    );
    const row = rows[0];
    return { countsChanged: !row || row.is_new || !row.was_seen_today };
  },

  /** Total distinct visitors, and distinct visitors since midnight in `timeZone`. */
  async counts(db: Queryable, timeZone: string): Promise<VisitorCounts> {
    const { rows } = await db.query<{ total: number; today: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE last_seen >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1)::int AS today
         FROM visitors`,
      [timeZone],
    );
    return rows[0] ?? { total: 0, today: 0 };
  },
};

export type VisitorRepository = typeof visitorRepository;
