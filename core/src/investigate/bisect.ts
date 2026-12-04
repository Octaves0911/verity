import { getCommit, isAncestor } from '../repo/history';
import type { ObjectStore } from '../store';
import type { Hash } from '../types';

/**
 * The versions bisect searches, oldest first: the first-parent chain from `bad` back to where
 * `good` is included, `good` itself excluded. Null when `good` is not an ancestor of `bad`.
 */
export function bisectPath(store: ObjectStore, good: Hash, bad: Hash): Hash[] | null {
  if (good === bad || !isAncestor(store, good, bad)) return null;
  const path: Hash[] = [];
  let current: Hash | undefined = bad;
  // Every version on the chain that already contains `good`. They form an unbroken run back from
  // `bad`, ending at `good` itself or at the merge that brought it in.
  while (current !== undefined && current !== good && isAncestor(store, good, current)) {
    path.push(current);
    current = getCommit(store, current).parents[0];
  }
  return path.reverse();
}

export interface BisectStep {
  commit: Hash;
  good: boolean;
}

export type BisectResult =
  | {
      status: 'found';
      /** The first version on the path where the check fails. */
      firstBad: Hash;
      /** The version before it, where the check passes (`good` when nothing passed in between). */
      lastGood: Hash;
      /** Checks in the order they ran, both ends included. */
      steps: BisectStep[];
      /** How many versions were in the search. */
      searched: number;
    }
  | { status: 'not-ancestor' }
  /** The version marked bad passes the check: nothing to find. */
  | { status: 'bad-passes'; steps: BisectStep[] }
  /** The version marked good fails the check already. */
  | { status: 'good-fails'; steps: BisectStep[] };

/**
 * Finds the first version between `good` and `bad` where `passes` turns false, by binary search
 * over `bisectPath`. Both ends are checked first. On a history where the check passes up to some
 * version and fails from then on, this is exactly the version that broke it (property P11);
 * otherwise it is a version that fails right after one that passes.
 */
export function bisect(
  store: ObjectStore,
  good: Hash,
  bad: Hash,
  passes: (commit: Hash) => boolean,
): BisectResult {
  const path = bisectPath(store, good, bad);
  if (!path) return { status: 'not-ancestor' };
  const steps: BisectStep[] = [];
  const check = (commit: Hash) => {
    const ok = passes(commit);
    steps.push({ commit, good: ok });
    return ok;
  };
  if (check(bad)) return { status: 'bad-passes', steps };
  if (!check(good)) return { status: 'good-fails', steps };
  // Invariant: path[lo] passes (lo = -1 is `good`), path[hi] fails (hi = last is `bad`).
  let lo = -1;
  let hi = path.length - 1;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (check(path[mid]!)) lo = mid;
    else hi = mid;
  }
  return {
    status: 'found',
    firstBad: path[hi]!,
    lastGood: lo < 0 ? good : path[lo]!,
    steps,
    searched: path.length,
  };
}
