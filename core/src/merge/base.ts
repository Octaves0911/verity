import type { ObjectStore } from '../store';
import type { Hash } from '../types';
import { getCommit, ancestors } from '../repo/history';
import { emptyWorkbook, writeWorkbook } from '../workbook';
import { mergeSnapshots } from './snapshot';

/**
 * The best common ancestors of two commits: commits both can reach, that are not themselves
 * ancestors of another such commit. Usually one; several after criss-cross merges.
 */
export function lowestCommonAncestors(store: ObjectStore, a: Hash, b: Hash): Hash[] {
  const fromA = ancestors(store, [a]);
  const common = [...ancestors(store, [b])].filter((hash) => fromA.has(hash));
  // Everything reachable from the parents of a common commit is dominated by that commit.
  const dominated = ancestors(
    store,
    common.flatMap((hash) => getCommit(store, hash).parents),
  );
  return common.filter((hash) => !dominated.has(hash)).sort();
}

/**
 * Snapshot to use as the base of a three-way merge between two commits.
 * One common ancestor: its snapshot. Several: they are merged first (recursively), settling any
 * conflict in favor of the first. No common ancestor (unrelated histories): an empty workbook, so
 * every sheet counts as added by both sides.
 */
export function mergeBaseSnapshot(store: ObjectStore, a: Hash, b: Hash): Hash {
  const bases = lowestCommonAncestors(store, a, b);
  if (bases.length === 0) return writeWorkbook(store, emptyWorkbook());
  let snapshot = getCommit(store, bases[0]!).snapshot;
  for (const next of bases.slice(1)) {
    const virtualBase = mergeBaseSnapshot(store, bases[0]!, next);
    snapshot = mergeSnapshots(
      store,
      virtualBase,
      snapshot,
      getCommit(store, next).snapshot,
    ).snapshot;
  }
  return snapshot;
}
