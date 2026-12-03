import { getCommit, isAncestor } from '../repo/history';
import {
  headCommitHash,
  isDirty,
  logRef,
  moveBranch,
  requireInitialized,
  writeCommit,
} from '../repo/repo';
import { RepoError, type Repo } from '../repo/types';
import type { Author, Hash } from '../types';
import { mergeBaseSnapshot } from './base';
import { mergeSnapshots } from './snapshot';
import type { MergeResult, Resolutions } from './types';

export type MergePlan =
  /** The other scenario's versions are already part of this one. */
  | { type: 'up-to-date'; oursCommit: Hash; theirsCommit: Hash }
  /** This scenario has nothing the other lacks, so it can simply move forward. */
  | { type: 'fast-forward'; oursCommit: Hash; theirsCommit: Hash }
  | {
      type: 'three-way';
      oursCommit: Hash;
      theirsCommit: Hash;
      baseSnapshot: Hash;
      result: MergeResult;
    };

function tipOf(repo: Repo, name: string): Hash {
  const tip = repo.refs.branches[name];
  if (tip === undefined) throw new RepoError('BRANCH_NOT_FOUND', `Scenario not found: ${name}`);
  return tip;
}

/**
 * Works out what merging `theirs` into the current scenario would do, without changing anything.
 * Use it to preview conflicts and to re-check them as resolutions are chosen.
 */
export function planMerge(repo: Repo, theirs: string, resolutions: Resolutions = {}): MergePlan {
  const { head } = requireInitialized(repo);
  if (head.kind === 'detached') {
    throw new RepoError('DETACHED_HEAD', 'Switch to a scenario before merging');
  }
  const oursCommit = headCommitHash(repo);
  const theirsCommit = tipOf(repo, theirs);
  if (isAncestor(repo.store, theirsCommit, oursCommit)) {
    return { type: 'up-to-date', oursCommit, theirsCommit };
  }
  if (isAncestor(repo.store, oursCommit, theirsCommit)) {
    return { type: 'fast-forward', oursCommit, theirsCommit };
  }
  const baseSnapshot = mergeBaseSnapshot(repo.store, oursCommit, theirsCommit);
  const result = mergeSnapshots(
    repo.store,
    baseSnapshot,
    getCommit(repo.store, oursCommit).snapshot,
    getCommit(repo.store, theirsCommit).snapshot,
    resolutions,
  );
  return { type: 'three-way', oursCommit, theirsCommit, baseSnapshot, result };
}

export interface MergeBranchOptions {
  author: Author;
  message?: string;
  resolutions?: Resolutions;
  /** Create a merge commit even when the scenario could just move forward. Default: false. */
  noFastForward?: boolean;
}

export type MergeOutcome =
  | { status: 'up-to-date' }
  | { status: 'fast-forward'; commit: Hash }
  | { status: 'merged'; commit: Hash; result: MergeResult }
  /** Conflicts remain. Nothing was changed. */
  | { status: 'conflicts'; result: MergeResult };

/**
 * Merges another scenario into the current one. Refuses if there are unsaved changes. If any
 * conflict is unresolved, nothing changes and the result lists what is left to settle.
 */
export function mergeBranch(repo: Repo, theirs: string, options: MergeBranchOptions): MergeOutcome {
  const { head } = requireInitialized(repo);
  if (head.kind === 'detached') {
    throw new RepoError('DETACHED_HEAD', 'Switch to a scenario before merging');
  }
  if (isDirty(repo)) {
    throw new RepoError('DIRTY_WORKING_TREE', 'Save or discard your changes before merging');
  }

  const plan = planMerge(repo, theirs, options.resolutions);
  if (plan.type === 'up-to-date') return { status: 'up-to-date' };

  if (plan.type === 'fast-forward' && !options.noFastForward) {
    moveBranch(repo, head.name, plan.theirsCommit, `merge ${theirs} (fast-forward)`);
    logRef(repo, 'HEAD', plan.oursCommit, plan.theirsCommit, `merge ${theirs} (fast-forward)`);
    repo.refs.working = getCommit(repo.store, plan.theirsCommit).snapshot;
    return { status: 'fast-forward', commit: plan.theirsCommit };
  }

  const result =
    plan.type === 'three-way'
      ? plan.result
      : mergeSnapshots(
          repo.store,
          getCommit(repo.store, plan.oursCommit).snapshot,
          getCommit(repo.store, plan.oursCommit).snapshot,
          getCommit(repo.store, plan.theirsCommit).snapshot,
        );
  if (result.unresolved > 0) return { status: 'conflicts', result };

  // The merged snapshot is already stored; write the commit, then move the branch.
  const commit = writeCommit(repo, {
    snapshot: result.snapshot,
    parents: [plan.oursCommit, plan.theirsCommit],
    author: options.author,
    message: options.message ?? `Merge "${theirs}" into "${head.name}"`,
  });
  moveBranch(repo, head.name, commit, `merge ${theirs}`);
  logRef(repo, 'HEAD', plan.oursCommit, commit, `merge ${theirs}`);
  repo.refs.working = result.snapshot;
  return { status: 'merged', commit, result };
}
