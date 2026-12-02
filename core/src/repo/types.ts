import type { ObjectStore } from '../store';
import type { Hash } from '../types';

export type Head = { kind: 'branch'; name: string } | { kind: 'detached'; commit: Hash };

/**
 * One movement of a ref. The log is how deleted branches and discarded work are recovered.
 * `ref` is "HEAD", "working" or "branch/<name>". Hashes are commit hashes, except for
 * "working" entries where they are snapshot hashes.
 */
export interface ReflogEntry {
  ref: string;
  from: Hash | null;
  to: Hash | null;
  action: string;
  timestamp: number;
}

/** All mutable repository state. Plain JSON, so persistence is a straight copy. */
export interface RefState {
  defaultBranch: string;
  branches: Record<string, Hash>;
  /** `null` until `init` runs. */
  head: Head | null;
  /** Snapshot hash of the working tree (uncommitted edits on top of HEAD). */
  working: Hash | null;
  reflog: ReflogEntry[];
}

export interface Repo {
  store: ObjectStore;
  refs: RefState;
  now: () => number;
}

export type RepoErrorCode =
  | 'NOT_INITIALIZED'
  | 'ALREADY_INITIALIZED'
  | 'NOTHING_TO_COMMIT'
  | 'EMPTY_MESSAGE'
  | 'DIRTY_WORKING_TREE'
  | 'DETACHED_HEAD'
  | 'BRANCH_EXISTS'
  | 'BRANCH_NOT_FOUND'
  | 'INVALID_BRANCH_NAME'
  | 'CANNOT_DELETE_CURRENT'
  | 'UNMERGED_BRANCH'
  | 'COMMIT_NOT_FOUND'
  | 'NOT_IN_HISTORY'
  | 'CANNOT_REVERT_ROOT'
  | 'INVALID_PARENT';

export class RepoError extends Error {
  constructor(
    public readonly code: RepoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RepoError';
  }
}
