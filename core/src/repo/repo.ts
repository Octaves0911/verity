import { MemoryObjectStore, getTyped, type ObjectStore } from '../store';
import type { Author, CommitObject, Hash, WorkbookData } from '../types';
import { writeWorkbook } from '../workbook';
import { getCommit } from './history';
import { RepoError, type Head, type RefState, type Repo } from './types';

export function emptyRefState(defaultBranch = 'main'): RefState {
  return { defaultBranch, branches: {}, head: null, working: null, reflog: [] };
}

export interface CreateRepoOptions {
  store?: ObjectStore;
  refs?: RefState;
  /** Millisecond clock. Inject a fake one in tests. */
  now?: () => number;
}

export function createRepo(options: CreateRepoOptions = {}): Repo {
  return {
    store: options.store ?? new MemoryObjectStore(),
    refs: options.refs ?? emptyRefState(),
    now: options.now ?? Date.now,
  };
}

/* -------------------------------------------------------------------------- */
/* Helpers shared by the repo modules                                         */
/* -------------------------------------------------------------------------- */

export function requireInitialized(repo: Repo): { head: Head; working: Hash } {
  const { head, working } = repo.refs;
  if (head === null || working === null) {
    throw new RepoError('NOT_INITIALIZED', 'Start tracking this workbook first');
  }
  return { head, working };
}

export function logRef(
  repo: Repo,
  ref: string,
  from: Hash | null,
  to: Hash | null,
  action: string,
): void {
  repo.refs.reflog.push({ ref, from, to, action, timestamp: repo.now() });
}

/** Moves (or creates, or deletes) a branch pointer and records it. */
export function moveBranch(repo: Repo, name: string, to: Hash | null, action: string): void {
  const from = repo.refs.branches[name] ?? null;
  if (to === null) delete repo.refs.branches[name];
  else repo.refs.branches[name] = to;
  logRef(repo, `branch/${name}`, from, to, action);
}

/** The commit HEAD points at. */
export function headCommitHash(repo: Repo): Hash {
  const { head } = requireInitialized(repo);
  if (head.kind === 'detached') return head.commit;
  const tip = repo.refs.branches[head.name];
  if (tip === undefined)
    throw new RepoError('BRANCH_NOT_FOUND', `Scenario not found: ${head.name}`);
  return tip;
}

/** Name of the checked-out branch, or `null` when viewing an old version. */
export function currentBranch(repo: Repo): string | null {
  const { head } = requireInitialized(repo);
  return head.kind === 'branch' ? head.name : null;
}

export function getWorkingSnapshot(repo: Repo): Hash {
  return requireInitialized(repo).working;
}

/** True when the working tree differs from the commit HEAD points at. */
export function isDirty(repo: Repo): boolean {
  const { working } = requireInitialized(repo);
  return working !== getCommit(repo.store, headCommitHash(repo)).snapshot;
}

/* -------------------------------------------------------------------------- */
/* Writing commits                                                            */
/* -------------------------------------------------------------------------- */

export interface WriteCommitInput {
  snapshot: Hash;
  parents: Hash[];
  author: Author;
  message: string;
  body?: string;
}

/**
 * Writes a commit object without moving any ref. Merge and revert build on this, then move
 * the branch once everything is stored, so a failed write can never leave a dangling ref.
 */
export function writeCommit(repo: Repo, input: WriteCommitInput): Hash {
  const message = input.message.trim();
  if (message === '') throw new RepoError('EMPTY_MESSAGE', 'Add a message describing this version');
  getTyped(repo.store, input.snapshot, 'snapshot');
  for (const parent of input.parents) getCommit(repo.store, parent);
  const commit: CommitObject = {
    type: 'commit',
    snapshot: input.snapshot,
    parents: [...input.parents],
    author: { ...input.author },
    timestamp: repo.now(),
    message,
  };
  const body = input.body?.trim();
  if (body) commit.body = body;
  return repo.store.put(commit);
}

/* -------------------------------------------------------------------------- */
/* init and commit                                                            */
/* -------------------------------------------------------------------------- */

export interface InitOptions {
  author: Author;
  message?: string;
  defaultBranch?: string;
}

/** "Start tracking": creates the first commit from a workbook and checks out the default branch. */
export function init(repo: Repo, workbook: WorkbookData, options: InitOptions): Hash {
  if (repo.refs.head !== null) {
    throw new RepoError('ALREADY_INITIALIZED', 'This workbook is already tracked');
  }
  const branch = options.defaultBranch ?? repo.refs.defaultBranch;
  // Everything is written before any ref moves.
  const snapshot = writeWorkbook(repo.store, workbook);
  const first = writeCommit(repo, {
    snapshot,
    parents: [],
    author: options.author,
    message: options.message ?? 'Initial version',
  });
  repo.refs.defaultBranch = branch;
  moveBranch(repo, branch, first, 'init');
  repo.refs.head = { kind: 'branch', name: branch };
  repo.refs.working = snapshot;
  logRef(repo, 'HEAD', null, first, 'init');
  return first;
}

export interface CommitInput {
  message: string;
  body?: string;
  author: Author;
}

/** "Save version": freezes the working tree into a new commit on the current branch. */
export function commit(repo: Repo, input: CommitInput): Hash {
  const { head, working } = requireInitialized(repo);
  if (head.kind === 'detached') {
    throw new RepoError(
      'DETACHED_HEAD',
      'You are viewing an old version. Switch to a scenario before saving.',
    );
  }
  const parent = headCommitHash(repo);
  if (getCommit(repo.store, parent).snapshot === working) {
    throw new RepoError('NOTHING_TO_COMMIT', 'There are no changes to save');
  }
  // Atomic: the commit object is stored first, and only then does the branch move.
  const hash = writeCommit(repo, {
    snapshot: working,
    parents: [parent],
    author: input.author,
    message: input.message,
    body: input.body,
  });
  moveBranch(repo, head.name, hash, 'commit');
  logRef(repo, 'HEAD', parent, hash, 'commit');
  return hash;
}

/* -------------------------------------------------------------------------- */
/* Working tree                                                               */
/* -------------------------------------------------------------------------- */

/** Replaces the working tree. Not allowed while viewing an old version (it is read-only). */
export function setWorking(repo: Repo, snapshot: Hash): void {
  const { head } = requireInitialized(repo);
  if (head.kind === 'detached') {
    throw new RepoError('DETACHED_HEAD', 'You are viewing an old version, which is read-only');
  }
  getTyped(repo.store, snapshot, 'snapshot');
  repo.refs.working = snapshot;
}

/** Applies an edit function (for example `setCell`) to the working tree. */
export function updateWorking(
  repo: Repo,
  edit: (store: ObjectStore, snapshot: Hash) => Hash,
): Hash {
  const { working } = requireInitialized(repo);
  const next = edit(repo.store, working);
  setWorking(repo, next);
  return next;
}

/**
 * Throws away uncommitted changes. The discarded snapshot stays in the object store and in the
 * reflog, so it can be recovered.
 */
export function discardChanges(repo: Repo): void {
  const { working } = requireInitialized(repo);
  const target = getCommit(repo.store, headCommitHash(repo)).snapshot;
  if (working === target) return;
  logRef(repo, 'working', working, target, 'discard');
  repo.refs.working = target;
}

/* -------------------------------------------------------------------------- */
/* Switching                                                                  */
/* -------------------------------------------------------------------------- */

export interface SwitchOptions {
  /** Discard uncommitted changes instead of refusing to switch. */
  discard?: boolean;
}

function checkClean(repo: Repo, options: SwitchOptions): void {
  if (!isDirty(repo)) return;
  if (!options.discard) {
    throw new RepoError(
      'DIRTY_WORKING_TREE',
      'You have unsaved changes. Save a version or discard them first.',
    );
  }
  discardChanges(repo);
}

/**
 * "Switch scenario": checks out a branch. Refuses when there are uncommitted changes, unless the
 * other scenario is at the very same version: then the unsaved changes come along, as with
 * `git checkout -b` (nothing in them can clash). With `discard`, they are thrown away instead.
 */
export function switchBranch(repo: Repo, name: string, options: SwitchOptions = {}): void {
  const { head } = requireInitialized(repo);
  const tip = repo.refs.branches[name];
  if (tip === undefined) throw new RepoError('BRANCH_NOT_FOUND', `Scenario not found: ${name}`);
  if (head.kind === 'branch' && head.name === name) return;
  const from = headCommitHash(repo);
  if (tip === from && !options.discard) {
    repo.refs.head = { kind: 'branch', name };
    logRef(repo, 'HEAD', from, tip, `switch to ${name} (keeping unsaved changes)`);
    return;
  }
  checkClean(repo, options);
  repo.refs.head = { kind: 'branch', name };
  repo.refs.working = getCommit(repo.store, tip).snapshot;
  logRef(repo, 'HEAD', from, tip, `switch to ${name}`);
}

/** Opens any commit as a read-only (detached) view. */
export function viewCommit(repo: Repo, hash: Hash, options: SwitchOptions = {}): void {
  requireInitialized(repo);
  const target = getCommit(repo.store, hash);
  checkClean(repo, options);
  const from = headCommitHash(repo);
  repo.refs.head = { kind: 'detached', commit: hash };
  repo.refs.working = target.snapshot;
  logRef(repo, 'HEAD', from, hash, 'view version');
}
