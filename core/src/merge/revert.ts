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
import { mergeSnapshots } from './snapshot';
import type { MergeResult, Resolutions } from './types';

export interface RevertOptions {
  /**
   * For a merge commit: which parent to restore. 0 (the default) is the scenario that was merged
   * into, so reverting a merge removes what it brought in.
   */
  parent?: number;
  resolutions?: Resolutions;
}

export type RevertPlan =
  /** The current state already is what reverting would produce. */
  { type: 'no-changes' } | { type: 'revert'; target: Hash; restoresTo: Hash; result: MergeResult };

function checkRevertable(repo: Repo, target: Hash, parentIndex: number): Hash {
  const { head } = requireInitialized(repo);
  if (head.kind === 'detached') {
    throw new RepoError('DETACHED_HEAD', 'Switch to a scenario before undoing a version');
  }
  const commit = getCommit(repo.store, target);
  if (!isAncestor(repo.store, target, headCommitHash(repo))) {
    throw new RepoError('NOT_IN_HISTORY', "That version is not part of this scenario's history");
  }
  if (commit.parents.length === 0) {
    throw new RepoError(
      'CANNOT_REVERT_ROOT',
      'The first version has nothing before it to go back to',
    );
  }
  const parent = commit.parents[parentIndex];
  if (parent === undefined) {
    throw new RepoError('INVALID_PARENT', `This version has no parent number ${parentIndex}`);
  }
  return parent;
}

/**
 * Works out what undoing `target` would do to the current scenario, without changing anything.
 *
 * The undo is a three-way merge: the version itself is the base, the current state is "ours", and
 * the version before it is "theirs". Edits made since then that clash with the undo show up as
 * ordinary merge conflicts.
 */
export function planRevert(repo: Repo, target: Hash, options: RevertOptions = {}): RevertPlan {
  const restoresTo = checkRevertable(repo, target, options.parent ?? 0);
  const current = getCommit(repo.store, headCommitHash(repo)).snapshot;
  const result = mergeSnapshots(
    repo.store,
    getCommit(repo.store, target).snapshot,
    current,
    getCommit(repo.store, restoresTo).snapshot,
    options.resolutions ?? {},
  );
  // Settled in favor of the current state (or nothing to undo): there is nothing new to save.
  if (result.unresolved === 0 && result.snapshot === current) return { type: 'no-changes' };
  return { type: 'revert', target, restoresTo, result };
}

export interface RevertCommitOptions extends RevertOptions {
  author: Author;
  message?: string;
}

export type RevertOutcome =
  | { status: 'reverted'; commit: Hash; result: MergeResult }
  | { status: 'no-changes' }
  /** Later edits clash with the undo. Nothing was changed. */
  | { status: 'conflicts'; result: MergeResult };

/**
 * "Undo a version": adds a new version that reverses `target`. History is never rewritten, so the
 * original version and everything after it stay in the log, and the undo can itself be undone.
 */
export function revertCommit(
  repo: Repo,
  target: Hash,
  options: RevertCommitOptions,
): RevertOutcome {
  requireInitialized(repo);
  const plan = planRevert(repo, target, options);
  if (isDirty(repo)) {
    throw new RepoError(
      'DIRTY_WORKING_TREE',
      'Save or discard your changes before undoing a version',
    );
  }
  if (plan.type === 'no-changes') return { status: 'no-changes' };
  if (plan.result.unresolved > 0) return { status: 'conflicts', result: plan.result };

  const parent = headCommitHash(repo);
  const reverted = getCommit(repo.store, target);
  const commit = writeCommit(repo, {
    snapshot: plan.result.snapshot,
    parents: [parent],
    author: options.author,
    message: options.message ?? `Revert "${reverted.message}"`,
    body: `This undoes version ${target.slice(0, 8)}.`,
  });
  const { head } = requireInitialized(repo);
  if (head.kind === 'branch') moveBranch(repo, head.name, commit, 'revert');
  logRef(repo, 'HEAD', parent, commit, 'revert');
  repo.refs.working = plan.result.snapshot;
  return { status: 'reverted', commit, result: plan.result };
}
