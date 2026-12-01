export const POSITION_STEP = 1024;

/**
 * Fractional ordering: a task dropped between two neighbours gets the midpoint of
 * their positions, so a move only ever rewrites one row. The server renumbers a
 * column if gaps ever get too small.
 */
export function positionBetween(prev: number | undefined, next: number | undefined): number {
  if (prev === undefined && next === undefined) return POSITION_STEP;
  if (prev === undefined) return next! - POSITION_STEP;
  if (next === undefined) return prev + POSITION_STEP;
  return (prev + next) / 2;
}

/** Position for dropping `movedId` at `index` of `list` (list as currently rendered). */
export function positionForDrop<T extends { id: string; position: number }>(
  list: readonly T[],
  movedId: string,
  index: number,
): number {
  const others = list.filter((t) => t.id !== movedId);
  return positionBetween(others[index - 1]?.position, others[index]?.position);
}

export function compareTasks(a: { position: number; id: string }, b: { position: number; id: string }): number {
  return a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
