import { declareConflict, type MergeContext } from './context';
import { mergeOrder } from './order';
import type { SheetId } from '../types';

/**
 * Merges the order of rows, columns or sheets, declaring a conflict for every ID that both sides
 * moved to different places. A move conflict resolved as "theirs" takes the other side's place.
 */
export function mergeAxis(
  ctx: MergeContext,
  axis: 'row' | 'col' | 'sheet',
  sheetId: SheetId | null,
  base: readonly string[],
  ours: readonly string[],
  theirs: readonly string[],
  removed: Set<string>,
): string[] {
  const first = mergeOrder({ base, ours, theirs, removed });
  if (first.moveConflicts.length === 0) return first.order;

  const preferTheirs = new Set<string>();
  for (const axisId of first.moveConflicts) {
    const resolution = declareConflict(ctx, `axis-move:${axis}:${sheetId ?? ''}:${axisId}`, {
      kind: 'axis-move',
      axis,
      sheetId,
      axisId,
    });
    if (resolution?.choice === 'theirs') preferTheirs.add(axisId);
  }
  return preferTheirs.size > 0
    ? mergeOrder({ base, ours, theirs, removed, preferTheirs }).order
    : first.order;
}
