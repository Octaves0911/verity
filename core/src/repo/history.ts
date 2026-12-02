import type { ObjectStore } from '../store';
import type { CommitObject, Hash } from '../types';
import { RepoError, type Repo } from './types';

export function getCommit(store: ObjectStore, hash: Hash): CommitObject {
  const object = store.get(hash);
  if (!object || object.type !== 'commit') {
    throw new RepoError('COMMIT_NOT_FOUND', `Version not found: ${hash}`);
  }
  return object;
}

/** All commits reachable from `tips`, tips included. */
export function ancestors(store: ObjectStore, tips: Hash[]): Set<Hash> {
  const seen = new Set<Hash>();
  const stack = [...tips];
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash)) continue;
    seen.add(hash);
    for (const parent of getCommit(store, hash).parents) stack.push(parent);
  }
  return seen;
}

/** True when `candidate` is `descendant` or one of its ancestors. */
export function isAncestor(store: ObjectStore, candidate: Hash, descendant: Hash): boolean {
  return ancestors(store, [descendant]).has(candidate);
}

export interface LogEntry {
  hash: Hash;
  commit: CommitObject;
}

/**
 * Commits reachable from `from`, newest first. Children always come before their parents;
 * among commits that are ready at the same time, newer timestamps come first and the hash
 * breaks ties, so the order is deterministic.
 */
export function log(store: ObjectStore, from: Hash | Hash[], limit = Infinity): LogEntry[] {
  const tips = Array.isArray(from) ? from : [from];
  const nodes = ancestors(store, tips);
  const commits = new Map<Hash, CommitObject>();
  for (const hash of nodes) commits.set(hash, getCommit(store, hash));

  // Number of children (inside the reachable set) not yet emitted.
  const pending = new Map<Hash, number>([...nodes].map((hash) => [hash, 0]));
  for (const commit of commits.values()) {
    for (const parent of new Set(commit.parents)) pending.set(parent, pending.get(parent)! + 1);
  }

  const ready = [...nodes].filter((hash) => pending.get(hash) === 0);
  const out: LogEntry[] = [];
  while (ready.length > 0 && out.length < limit) {
    let best = 0;
    for (let i = 1; i < ready.length; i++) {
      const a = commits.get(ready[i]!)!;
      const b = commits.get(ready[best]!)!;
      if (a.timestamp > b.timestamp || (a.timestamp === b.timestamp && ready[i]! < ready[best]!)) {
        best = i;
      }
    }
    const [hash] = ready.splice(best, 1) as [Hash];
    const commit = commits.get(hash)!;
    out.push({ hash, commit });
    for (const parent of new Set(commit.parents)) {
      const left = pending.get(parent)! - 1;
      pending.set(parent, left);
      if (left === 0) ready.push(parent);
    }
  }
  return out;
}

/** Tips of every branch, sorted by branch name. */
export function allBranchTips(repo: Repo): Hash[] {
  return Object.keys(repo.refs.branches)
    .sort()
    .map((name) => repo.refs.branches[name]!);
}

/**
 * How many commits `branch` has that `base` lacks (ahead), and the reverse (behind).
 */
export function aheadBehind(
  repo: Repo,
  branch: string,
  base: string = repo.refs.defaultBranch,
): { ahead: number; behind: number } {
  const tip = repo.refs.branches[branch];
  const baseTip = repo.refs.branches[base];
  if (tip === undefined) throw new RepoError('BRANCH_NOT_FOUND', `Scenario not found: ${branch}`);
  if (baseTip === undefined) throw new RepoError('BRANCH_NOT_FOUND', `Scenario not found: ${base}`);
  const mine = ancestors(repo.store, [tip]);
  const theirs = ancestors(repo.store, [baseTip]);
  let ahead = 0;
  let behind = 0;
  for (const hash of mine) if (!theirs.has(hash)) ahead++;
  for (const hash of theirs) if (!mine.has(hash)) behind++;
  return { ahead, behind };
}
