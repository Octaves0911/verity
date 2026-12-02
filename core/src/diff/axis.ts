import type { AxisChange } from './types';

/**
 * Indexes of one longest strictly increasing subsequence of `seq` (patience sorting, O(n log n)).
 * The choice among equally long runs is deterministic.
 */
export function longestIncreasingSubsequence(seq: number[]): number[] {
  const tails: number[] = []; // tails[k] = index in seq of the smallest tail of a run of length k+1
  const prev: number[] = new Array<number>(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]!]! < seq[i]!) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const out: number[] = [];
  let k = tails.length > 0 ? tails[tails.length - 1]! : -1;
  while (k >= 0) {
    out.push(k);
    k = prev[k]!;
  }
  return out.reverse();
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Compares two ID lists. Inserted and deleted IDs are found by set difference. Of the IDs in
 * both lists, the longest run that keeps its relative order is "unchanged"; the rest are moved.
 * Returns `null` when the lists are identical.
 *
 * This is a pure function of its two arguments, so inverting a change is the same as calling it
 * with the arguments swapped.
 */
export function diffAxis(before: readonly string[], after: readonly string[]): AxisChange | null {
  if (sameList(before, after)) return null;

  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  const deleted = before.filter((id) => !afterSet.has(id));
  const inserted = after.filter((id) => !beforeSet.has(id));

  const positionInAfter = new Map(after.map((id, i) => [id, i]));
  const common = before.filter((id) => afterSet.has(id));
  const keepIndexes = longestIncreasingSubsequence(common.map((id) => positionInAfter.get(id)!));
  const keep = new Set(keepIndexes.map((i) => common[i]!));
  const moved = after.filter((id) => beforeSet.has(id) && !keep.has(id));

  return { before: [...before], after: [...after], inserted, deleted, moved };
}
