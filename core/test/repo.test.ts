import { describe, expect, it } from 'vitest';
import {
  aheadBehind,
  commit,
  createBranch,
  currentBranch,
  deleteBranch,
  getCell,
  getCommit,
  getWorkingSnapshot,
  headCommitHash,
  init,
  isAncestor,
  isDirty,
  listBranches,
  log,
  MemoryObjectStore,
  renameBranch,
  RepoError,
  setCell,
  switchBranch,
  updateWorking,
  validateBranchName,
  verifyIntegrity,
  viewCommit,
  createRepo,
  type Repo,
  type RepoErrorCode,
} from '../src/index';
import { alice, bob, trackedWorkbook, type Fixture } from './repo-fixture';

function codeOf(fn: () => unknown): RepoErrorCode | 'no error' {
  try {
    fn();
    return 'no error';
  } catch (error) {
    if (error instanceof RepoError) return error.code;
    throw error;
  }
}

function edit(f: Fixture, row: number, col: number, value: number | string) {
  updateWorking(f.repo, (store, snap) =>
    setCell(store, snap, f.sheet.id, f.rows[row]!, f.cols[col]!, { value }),
  );
}

const valueAt = (f: Fixture, row: number, col: number) =>
  getCell(f.repo.store, getWorkingSnapshot(f.repo), f.sheet.id, f.rows[row]!, f.cols[col]!)?.value;

describe('init and commit', () => {
  it('init creates a root commit on main with a clean working tree', () => {
    const f = trackedWorkbook();
    const commitObject = getCommit(f.repo.store, f.firstCommit);
    expect(commitObject.parents).toEqual([]);
    expect(commitObject.message).toBe('Initial version');
    expect(f.repo.refs.branches).toEqual({ main: f.firstCommit });
    expect(currentBranch(f.repo)).toBe('main');
    expect(isDirty(f.repo)).toBe(false);
    expect(verifyIntegrity(f.repo).ok).toBe(true);
  });

  it('cannot be initialized twice or used before init', () => {
    const f = trackedWorkbook();
    expect(codeOf(() => init(f.repo, f.workbook, { author: alice }))).toBe('ALREADY_INITIALIZED');
    const blank = createRepo();
    expect(codeOf(() => commit(blank, { message: 'x', author: alice }))).toBe('NOT_INITIALIZED');
    expect(codeOf(() => listBranches(blank))).toBe('NOT_INITIALIZED');
  });

  it('saves a version: dirty, then clean, with the previous commit as parent', () => {
    const f = trackedWorkbook();
    edit(f, 2, 1, 42);
    expect(isDirty(f.repo)).toBe(true);
    const saved = commit(f.repo, { message: '  Add rent  ', body: 'Q1 rent', author: bob });
    const obj = getCommit(f.repo.store, saved);
    expect(obj).toMatchObject({ parents: [f.firstCommit], message: 'Add rent', body: 'Q1 rent' });
    expect(obj.author).toEqual({ name: 'Bob' });
    expect(f.repo.refs.branches.main).toBe(saved);
    expect(isDirty(f.repo)).toBe(false);
  });

  it('blocks empty commits and empty messages, and leaves state untouched', () => {
    const f = trackedWorkbook();
    expect(codeOf(() => commit(f.repo, { message: 'nothing', author: alice }))).toBe(
      'NOTHING_TO_COMMIT',
    );
    edit(f, 0, 0, 7);
    const before = structuredClone(f.repo.refs);
    expect(codeOf(() => commit(f.repo, { message: '   ', author: alice }))).toBe('EMPTY_MESSAGE');
    expect(f.repo.refs).toEqual(before);
  });

  it('treats an edit that restores the committed value as clean', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 999);
    expect(isDirty(f.repo)).toBe(true);
    edit(f, 0, 0, 100);
    expect(isDirty(f.repo)).toBe(false);
  });

  it('is atomic: if writing the commit fails, no ref moves', () => {
    const f = trackedWorkbook();
    edit(f, 1, 1, 5);
    const inner = f.repo.store;
    const failing: Repo = {
      ...f.repo,
      store: Object.assign(Object.create(inner), {
        put: (object: Parameters<typeof inner.put>[0]) => {
          if (object.type === 'commit') throw new Error('disk full');
          return inner.put(object);
        },
      }),
    };
    const refsBefore = structuredClone(f.repo.refs);
    expect(() => commit(failing, { message: 'will fail', author: alice })).toThrow('disk full');
    expect(f.repo.refs).toEqual(refsBefore);
  });
});

describe('branches', () => {
  it('creates, lists and switches scenarios', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'More hiring');
    expect(currentBranch(f.repo)).toBe('main');
    switchBranch(f.repo, 'More hiring');
    expect(currentBranch(f.repo)).toBe('More hiring');
    edit(f, 3, 2, 10);
    commit(f.repo, { message: 'Hire three', author: alice });
    switchBranch(f.repo, 'main');
    expect(valueAt(f, 3, 2)).toBeUndefined();
    switchBranch(f.repo, 'More hiring');
    expect(valueAt(f, 3, 2)).toBe(10);

    const branches = listBranches(f.repo);
    expect(branches.map((b) => b.name)).toEqual(['main', 'More hiring']);
    expect(branches[1]).toMatchObject({ isCurrent: true, isDefault: false, ahead: 1, behind: 0 });
  });

  it('counts ahead and behind against the default branch', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'plan');
    switchBranch(f.repo, 'plan');
    edit(f, 0, 0, 1);
    commit(f.repo, { message: 'p1', author: alice });
    edit(f, 0, 0, 2);
    commit(f.repo, { message: 'p2', author: alice });
    switchBranch(f.repo, 'main');
    edit(f, 1, 0, 3);
    commit(f.repo, { message: 'm1', author: alice });
    expect(aheadBehind(f.repo, 'plan')).toEqual({ ahead: 2, behind: 1 });
    expect(aheadBehind(f.repo, 'main')).toEqual({ ahead: 0, behind: 0 });
    expect(aheadBehind(f.repo, 'main', 'plan')).toEqual({ ahead: 1, behind: 2 });
  });

  it('refuses to switch with unsaved changes unless asked to discard them', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'other');
    switchBranch(f.repo, 'other');
    edit(f, 4, 2, 'only on other');
    commit(f.repo, { message: 'other moves on', author: alice });
    switchBranch(f.repo, 'main');
    edit(f, 0, 0, 555);
    const dirtySnapshot = getWorkingSnapshot(f.repo);
    expect(codeOf(() => switchBranch(f.repo, 'other'))).toBe('DIRTY_WORKING_TREE');
    expect(currentBranch(f.repo)).toBe('main');
    expect(getWorkingSnapshot(f.repo)).toBe(dirtySnapshot);

    switchBranch(f.repo, 'other', { discard: true });
    expect(currentBranch(f.repo)).toBe('other');
    expect(valueAt(f, 0, 0)).toBe(100);
    // The discarded work is still recoverable.
    const entry = f.repo.refs.reflog.find((e) => e.ref === 'working' && e.action === 'discard');
    expect(entry?.from).toBe(dirtySnapshot);
    expect(f.repo.store.has(dirtySnapshot)).toBe(true);
  });

  it('carries unsaved changes into a scenario at the same version, like git checkout -b', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 999);
    createBranch(f.repo, 'try it');
    switchBranch(f.repo, 'try it');
    expect(currentBranch(f.repo)).toBe('try it');
    expect(valueAt(f, 0, 0)).toBe(999);
    expect(isDirty(f.repo)).toBe(true);
    // Saving puts the change on the new scenario only.
    commit(f.repo, { message: 'on try it', author: alice });
    switchBranch(f.repo, 'main');
    expect(valueAt(f, 0, 0)).toBe(100);
    // With discard, the changes are dropped even when the version is the same.
    createBranch(f.repo, 'second');
    edit(f, 1, 0, 1);
    switchBranch(f.repo, 'second', { discard: true });
    expect(valueAt(f, 1, 0)).toBe(200);
  });

  it('validates scenario names and rejects duplicates and unknown commits', () => {
    const f = trackedWorkbook();
    expect(validateBranchName('Q3 plan (aggressive)')).toBeNull();
    for (const bad of ['', ' lead', 'trail ', '-x', 'a..b', 'a/', 'a~b', 'a:b', 'x'.repeat(101)]) {
      expect(validateBranchName(bad), JSON.stringify(bad)).not.toBeNull();
    }
    expect(codeOf(() => createBranch(f.repo, 'bad:name'))).toBe('INVALID_BRANCH_NAME');
    createBranch(f.repo, 'one');
    expect(codeOf(() => createBranch(f.repo, 'one'))).toBe('BRANCH_EXISTS');
    expect(codeOf(() => createBranch(f.repo, 'two', { from: 'f'.repeat(64) }))).toBe(
      'COMMIT_NOT_FOUND',
    );
    expect(codeOf(() => switchBranch(f.repo, 'nope'))).toBe('BRANCH_NOT_FOUND');
  });

  it('renames a branch, keeping HEAD and the default branch in sync', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'draft');
    switchBranch(f.repo, 'draft');
    renameBranch(f.repo, 'draft', 'final');
    expect(currentBranch(f.repo)).toBe('final');
    expect(Object.keys(f.repo.refs.branches).sort()).toEqual(['final', 'main']);
    expect(codeOf(() => renameBranch(f.repo, 'final', 'main'))).toBe('BRANCH_EXISTS');
    switchBranch(f.repo, 'main');
    renameBranch(f.repo, 'main', 'trunk');
    expect(f.repo.refs.defaultBranch).toBe('trunk');
  });

  it('deletes only branches that are safe to delete, and logs the deletion', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'merged');
    createBranch(f.repo, 'unmerged');
    switchBranch(f.repo, 'unmerged');
    edit(f, 0, 0, 1);
    const tip = commit(f.repo, { message: 'only here', author: alice });
    expect(codeOf(() => deleteBranch(f.repo, 'unmerged'))).toBe('CANNOT_DELETE_CURRENT');
    switchBranch(f.repo, 'main');
    expect(codeOf(() => deleteBranch(f.repo, 'unmerged'))).toBe('UNMERGED_BRANCH');
    expect(codeOf(() => deleteBranch(f.repo, 'main'))).toBe('CANNOT_DELETE_CURRENT');

    deleteBranch(f.repo, 'merged');
    expect(f.repo.refs.branches.merged).toBeUndefined();
    deleteBranch(f.repo, 'unmerged', { force: true });
    expect(f.repo.refs.reflog.at(-1)).toMatchObject({
      ref: 'branch/unmerged',
      from: tip,
      to: null,
      action: 'delete branch',
    });
    expect(f.repo.store.has(tip)).toBe(true);
  });
});

describe('viewing old versions', () => {
  it('opens a commit read-only and returns to a branch', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 111);
    const second = commit(f.repo, { message: 'second', author: alice });
    viewCommit(f.repo, f.firstCommit);
    expect(currentBranch(f.repo)).toBeNull();
    expect(valueAt(f, 0, 0)).toBe(100);
    expect(headCommitHash(f.repo)).toBe(f.firstCommit);
    expect(codeOf(() => edit(f, 0, 0, 1))).toBe('DETACHED_HEAD');
    expect(codeOf(() => commit(f.repo, { message: 'x', author: alice }))).toBe('DETACHED_HEAD');
    expect(isDirty(f.repo)).toBe(false);

    switchBranch(f.repo, 'main');
    expect(headCommitHash(f.repo)).toBe(second);
    expect(valueAt(f, 0, 0)).toBe(111);
  });

  it('asks before leaving unsaved changes when opening an old version', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 3);
    expect(codeOf(() => viewCommit(f.repo, f.firstCommit))).toBe('DIRTY_WORKING_TREE');
    viewCommit(f.repo, f.firstCommit, { discard: true });
    expect(currentBranch(f.repo)).toBeNull();
  });
});

describe('log', () => {
  it('lists commits newest first with children before parents', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'side');
    edit(f, 0, 0, 1);
    const m1 = commit(f.repo, { message: 'm1', author: alice });
    switchBranch(f.repo, 'side');
    edit(f, 1, 0, 2);
    const s1 = commit(f.repo, { message: 's1', author: alice });
    switchBranch(f.repo, 'main');
    edit(f, 2, 0, 3);
    const m2 = commit(f.repo, { message: 'm2', author: alice });

    const all = log(f.repo.store, [m2, s1]).map((e) => e.hash);
    expect(all).toEqual([m2, s1, m1, f.firstCommit]);
    expect(log(f.repo.store, m2).map((e) => e.commit.message)).toEqual([
      'm2',
      'm1',
      'Initial version',
    ]);
    expect(log(f.repo.store, m2, 2)).toHaveLength(2);
    // Same input, same output.
    expect(log(f.repo.store, [s1, m2]).map((e) => e.hash)).toEqual(all);
  });

  it('knows ancestry', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 1);
    const next = commit(f.repo, { message: 'next', author: alice });
    expect(isAncestor(f.repo.store, f.firstCommit, next)).toBe(true);
    expect(isAncestor(f.repo.store, next, f.firstCommit)).toBe(false);
    expect(isAncestor(f.repo.store, next, next)).toBe(true);
  });
});

describe('store identity', () => {
  it('a restored store (from entries) works with the same refs', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 5);
    commit(f.repo, { message: 'x', author: alice });
    const store = f.repo.store as MemoryObjectStore;
    const restored = createRepo({
      store: new MemoryObjectStore(store.entries()),
      refs: structuredClone(f.repo.refs),
    });
    expect(verifyIntegrity(restored).ok).toBe(true);
    expect(log(restored.store, headCommitHash(restored))).toHaveLength(2);
  });
});
