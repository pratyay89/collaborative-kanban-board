import { MAX_POSITION, MIN_POSITION_GAP } from './task.constants.js';

/**
 * Positions are fractional: a move writes one row, at the midpoint between its new
 * neighbours. When repeated inserts at the same spot exhaust float precision (or two
 * clients drop into the same slot) the column must be renumbered.
 */
export function needsRebalance(position: number, prev: number | null, next: number | null): boolean {
  return (
    (prev !== null && position - prev < MIN_POSITION_GAP) ||
    (next !== null && next - position < MIN_POSITION_GAP) ||
    Math.abs(position) > MAX_POSITION
  );
}
