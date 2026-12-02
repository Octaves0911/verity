import type { ObjectStore } from '../store';
import type { Hash } from '../types';
import { getCommit } from '../repo/history';
import { getWorkingSnapshot, headCommitHash } from '../repo/repo';
import type { Repo } from '../repo/types';
import { diffSnapshots } from './diff';
import type { WorkbookDiff } from './types';

export * from './types';
export { diffAxis, longestIncreasingSubsequence } from './axis';
export { classifyCellChange, diffSnapshots, diffStats, isEmptyDiff, type DiffStats } from './diff';
export { invertDiff } from './invert';
export { applyDiff } from './apply';

/** Diff between the snapshots of two commits. */
export function diffCommits(store: ObjectStore, before: Hash, after: Hash): WorkbookDiff {
  return diffSnapshots(store, getCommit(store, before).snapshot, getCommit(store, after).snapshot);
}

/** Diff between the current commit (HEAD) and the working tree: what "Save version" would save. */
export function diffWorkingTree(repo: Repo): WorkbookDiff {
  const head = getCommit(repo.store, headCommitHash(repo));
  return diffSnapshots(repo.store, head.snapshot, getWorkingSnapshot(repo));
}

/** Diff between the tips of two branches. */
export function diffBranches(repo: Repo, before: string, after: string): WorkbookDiff {
  const a = repo.refs.branches[before];
  const b = repo.refs.branches[after];
  if (a === undefined || b === undefined) {
    throw new Error(`Scenario not found: ${a === undefined ? before : after}`);
  }
  return diffCommits(repo.store, a, b);
}
