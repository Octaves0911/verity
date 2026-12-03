import type { Hash } from '../types';
import { aheadBehind, ancestors, getCommit } from './history';
import { headCommitHash, logRef, moveBranch, requireInitialized } from './repo';
import { RepoError, type Repo } from './types';

const MAX_NAME_LENGTH = 100;

/**
 * Scenario names are shown to people, so spaces are allowed ("More hiring"). The rules keep
 * names unambiguous and safe to display.
 */
export function validateBranchName(name: string): string | null {
  if (name.trim() !== name || name.length === 0)
    return 'Name cannot be empty or start or end with a space';
  if (name.length > MAX_NAME_LENGTH)
    return `Name cannot be longer than ${MAX_NAME_LENGTH} characters`;
  if (!/^[\p{L}\p{N}]/u.test(name)) return 'Name must start with a letter or number';
  if (/[\p{Cc}~^:?*[\]\\]/u.test(name)) return 'Name contains a character that is not allowed';
  if (name.includes('..') || name.endsWith('/') || name.endsWith('.')) {
    return 'Name cannot contain ".." or end with "/" or "."';
  }
  return null;
}

function assertValidName(name: string): void {
  const problem = validateBranchName(name);
  if (problem) throw new RepoError('INVALID_BRANCH_NAME', problem);
}

export interface BranchInfo {
  name: string;
  tip: Hash;
  isCurrent: boolean;
  isDefault: boolean;
  ahead: number;
  behind: number;
}

/** All branches, default first and then alphabetical, with counts against the default branch. */
export function listBranches(repo: Repo): BranchInfo[] {
  const { head } = requireInitialized(repo);
  const current = head.kind === 'branch' ? head.name : null;
  const base = repo.refs.defaultBranch;
  return Object.keys(repo.refs.branches)
    .sort((a, b) => (a === base ? -1 : b === base ? 1 : a < b ? -1 : a > b ? 1 : 0))
    .map((name) => ({
      name,
      tip: repo.refs.branches[name]!,
      isCurrent: name === current,
      isDefault: name === base,
      ...(repo.refs.branches[base] === undefined
        ? { ahead: 0, behind: 0 }
        : aheadBehind(repo, name, base)),
    }));
}

/** "New scenario": creates a branch at `from` (default: the current commit). Does not switch. */
export function createBranch(repo: Repo, name: string, options: { from?: Hash } = {}): Hash {
  requireInitialized(repo);
  assertValidName(name);
  if (repo.refs.branches[name] !== undefined) {
    throw new RepoError('BRANCH_EXISTS', `A scenario named "${name}" already exists`);
  }
  const target = options.from ?? headCommitHash(repo);
  getCommit(repo.store, target);
  moveBranch(repo, name, target, 'create branch');
  return target;
}

export function renameBranch(repo: Repo, oldName: string, newName: string): void {
  const { head } = requireInitialized(repo);
  const tip = repo.refs.branches[oldName];
  if (tip === undefined) throw new RepoError('BRANCH_NOT_FOUND', `Scenario not found: ${oldName}`);
  if (oldName === newName) return;
  assertValidName(newName);
  if (repo.refs.branches[newName] !== undefined) {
    throw new RepoError('BRANCH_EXISTS', `A scenario named "${newName}" already exists`);
  }
  moveBranch(repo, newName, tip, `rename from ${oldName}`);
  moveBranch(repo, oldName, null, `rename to ${newName}`);
  if (head.kind === 'branch' && head.name === oldName) {
    repo.refs.head = { kind: 'branch', name: newName };
    logRef(repo, 'HEAD', tip, tip, `rename scenario to ${newName}`);
  }
  if (repo.refs.defaultBranch === oldName) repo.refs.defaultBranch = newName;
}

export interface DeleteBranchOptions {
  /** Delete even if the branch has versions that no other scenario contains. */
  force?: boolean;
}

/**
 * Deletes a branch. The current branch cannot be deleted. Without `force`, the branch must be
 * fully contained in another scenario, so no saved version becomes unreachable. The deletion is
 * recorded in the reflog, and the commits stay in the object store.
 */
export function deleteBranch(repo: Repo, name: string, options: DeleteBranchOptions = {}): void {
  const { head } = requireInitialized(repo);
  const tip = repo.refs.branches[name];
  if (tip === undefined) throw new RepoError('BRANCH_NOT_FOUND', `Scenario not found: ${name}`);
  if (head.kind === 'branch' && head.name === name) {
    throw new RepoError(
      'CANNOT_DELETE_CURRENT',
      'Switch to another scenario before deleting this one',
    );
  }
  if (name === repo.refs.defaultBranch) {
    throw new RepoError('CANNOT_DELETE_CURRENT', 'The main scenario cannot be deleted');
  }
  if (!options.force) {
    const others = Object.keys(repo.refs.branches)
      .filter((other) => other !== name)
      .map((other) => repo.refs.branches[other]!);
    const covered = others.length > 0 && ancestors(repo.store, others).has(tip);
    if (!covered) {
      throw new RepoError(
        'UNMERGED_BRANCH',
        `"${name}" has saved versions that are not in any other scenario`,
      );
    }
  }
  moveBranch(repo, name, null, 'delete branch');
}
