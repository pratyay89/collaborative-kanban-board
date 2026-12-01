import type { Queryable } from '../../db/pool.js';
import type { VisitorCounts, VisitorRepository } from './visitor.repository.js';

export type VisitorStats = { totalVisitors: number; todayVisitors: number };

export interface VisitorService {
  /** Records a visit and returns the current stats. */
  recordVisit(visitorId: string): Promise<VisitorStats>;
  getStats(): Promise<VisitorStats>;
}

export type VisitorServiceDeps = {
  db: Queryable;
  repo: VisitorRepository;
  /** IANA zone that decides when "today" starts, e.g. Asia/Kolkata. */
  timeZone: string;
  /** Called when the numbers changed, to push them to everyone watching. */
  onChange: (stats: VisitorStats) => void;
};

/** How long counts may be served from memory. Keeps page loads cheap with many visitors. */
const CACHE_MS = 5_000;

const toStats = (c: VisitorCounts): VisitorStats => ({ totalVisitors: c.total, todayVisitors: c.today });

export function createVisitorService({ db, repo, timeZone, onChange }: VisitorServiceDeps): VisitorService {
  let cache: { stats: VisitorStats; at: number } | null = null;

  async function fresh(): Promise<VisitorStats> {
    const stats = toStats(await repo.counts(db, timeZone));
    cache = { stats, at: Date.now() };
    return stats;
  }

  return {
    async recordVisit(visitorId) {
      const { countsChanged } = await repo.recordVisit(db, visitorId, timeZone);
      if (!countsChanged && cache && Date.now() - cache.at < CACHE_MS) return cache.stats;
      const stats = await fresh();
      if (countsChanged) onChange(stats);
      return stats;
    },

    async getStats() {
      if (cache && Date.now() - cache.at < CACHE_MS) return cache.stats;
      return fresh();
    },
  };
}
