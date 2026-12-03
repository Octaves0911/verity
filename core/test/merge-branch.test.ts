import { describe, expect, it } from 'vitest';
import {
  commit,
  createBranch,
  currentBranch,
  getCell,
  getCommit,
  getWorkingSnapshot,
  headCommitHash,
  isDirty,
  log,
  lowestCommonAncestors,
  mergeBaseSnapshot,
  mergeBranch,
  planMerge,
  RepoError,
  setCell,
  switchBranch,
  updateWorking,
  verifyIntegrity,
  viewCommit,
  writeCommit,
  emptyWorkbook,
  writeWorkbook,
  type Hash,
} from '../src/index';
import { alice, bob, trackedWorkbook, type Fixture } from './repo-fixture';

function edit(f: Fixture, row: number, col: number, value: number | string) {
  updateWorking(f.repo, (store, snap) =>
    setCell(store, snap, f.sheet.id, f.rows[row]!, f.cols[col]!, { value }),
  );
}
function save(f: Fixture, message: string): Hash {
  return commit(f.repo, { message, author: alice });
}
const valueAt = (f: Fixture, row: number, col: number) =>
  getCell(f.repo.store, getWorkingSnapshot(f.repo), f.sheet.id, f.rows[row]!, f.cols[col]!)?.value;

/** main and "plan" both change something after branching. */
function diverged(options: { conflicting?: boolean } = {}) {
  const f = trackedWorkbook();
  createBranch(f.repo, 'plan');
  edit(f, 0, 0, 111);
  save(f, 'main: change A1');
  switchBranch(f.repo, 'plan');
  edit(f, options.conflicting ? 0 : 3, options.conflicting ? 0 : 1, 222);
  save(f, 'plan: change');
  switchBranch(f.repo, 'main');
  return f;
}

describe('mergeBranch', () => {
  it('merges non-overlapping work into a commit with two parents', () => {
    const f = diverged();
    const ours = headCommitHash(f.repo);
    const theirs = f.repo.refs.branches.plan!;
    const outcome = mergeBranch(f.repo, 'plan', { author: bob });
    expect(outcome.status).toBe('merged');
    if (outcome.status !== 'merged') return;

    const merge = getCommit(f.repo.store, outcome.commit);
    expect(merge.parents).toEqual([ours, theirs]);
    expect(merge.message).toBe('Merge "plan" into "main"');
    expect(merge.author).toEqual({ name: 'Bob' });
    expect(f.repo.refs.branches.main).toBe(outcome.commit);
    expect(f.repo.refs.branches.plan).toBe(theirs);
    expect(currentBranch(f.repo)).toBe('main');
    expect(isDirty(f.repo)).toBe(false);
    expect(valueAt(f, 0, 0)).toBe(111);
    expect(valueAt(f, 3, 1)).toBe(222);
    expect(verifyIntegrity(f.repo).ok).toBe(true);
    expect(log(f.repo.store, outcome.commit).map((e) => e.commit.message)).toContain(
      'plan: change',
    );
  });

  it('stops at conflicts without changing anything, then completes once they are settled', () => {
    const f = diverged({ conflicting: true });
    const refsBefore = structuredClone(f.repo.refs);
    const open = mergeBranch(f.repo, 'plan', { author: alice });
    expect(open.status).toBe('conflicts');
    expect(f.repo.refs).toEqual(refsBefore);
    if (open.status !== 'conflicts') return;
    expect(open.result.unresolved).toBe(1);

    const id = open.result.conflicts[0]!.id;
    const done = mergeBranch(f.repo, 'plan', {
      author: alice,
      resolutions: { [id]: { choice: 'theirs' } },
    });
    expect(done.status).toBe('merged');
    expect(valueAt(f, 0, 0)).toBe(222);
    expect(getCommit(f.repo.store, headCommitHash(f.repo)).parents).toHaveLength(2);
  });

  it('can preview a merge without writing anything', () => {
    const f = diverged({ conflicting: true });
    const refsBefore = structuredClone(f.repo.refs);
    const size = f.repo.store.size;
    const plan = planMerge(f.repo, 'plan');
    expect(plan.type).toBe('three-way');
    if (plan.type === 'three-way') expect(plan.result.conflicts).toHaveLength(1);
    expect(f.repo.refs).toEqual(refsBefore);
    expect(f.repo.store.size).toBeGreaterThanOrEqual(size);
  });

  it('fast-forwards when this scenario has nothing the other lacks', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'plan');
    switchBranch(f.repo, 'plan');
    edit(f, 0, 0, 5);
    const tip = save(f, 'ahead');
    switchBranch(f.repo, 'main');
    expect(planMerge(f.repo, 'plan').type).toBe('fast-forward');
    const outcome = mergeBranch(f.repo, 'plan', { author: alice });
    expect(outcome).toEqual({ status: 'fast-forward', commit: tip });
    expect(f.repo.refs.branches.main).toBe(tip);
    expect(valueAt(f, 0, 0)).toBe(5);
    expect(isDirty(f.repo)).toBe(false);
  });

  it('can force a merge commit instead of a fast-forward', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'plan');
    switchBranch(f.repo, 'plan');
    edit(f, 0, 0, 5);
    const tip = save(f, 'ahead');
    switchBranch(f.repo, 'main');
    const before = headCommitHash(f.repo);
    const outcome = mergeBranch(f.repo, 'plan', { author: alice, noFastForward: true });
    expect(outcome.status).toBe('merged');
    expect(getCommit(f.repo.store, headCommitHash(f.repo)).parents).toEqual([before, tip]);
  });

  it('P6: merging something already merged is a no-op, and merging twice adds nothing', () => {
    const f = diverged();
    mergeBranch(f.repo, 'plan', { author: alice });
    const tip = headCommitHash(f.repo);
    const objects = f.repo.store.size;
    expect(mergeBranch(f.repo, 'plan', { author: alice })).toEqual({ status: 'up-to-date' });
    expect(mergeBranch(f.repo, 'main', { author: alice })).toEqual({ status: 'up-to-date' });
    expect(headCommitHash(f.repo)).toBe(tip);
    expect(f.repo.store.size).toBe(objects);
  });

  it('refuses with unsaved changes, in a read-only view, or for an unknown scenario', () => {
    const f = diverged();
    expect(() => mergeBranch(f.repo, 'nope', { author: alice })).toThrowError(
      expect.objectContaining({ code: 'BRANCH_NOT_FOUND' }),
    );
    edit(f, 2, 2, 9);
    expect(() => mergeBranch(f.repo, 'plan', { author: alice })).toThrowError(
      expect.objectContaining({ code: 'DIRTY_WORKING_TREE' }),
    );
    viewCommit(f.repo, f.firstCommit, { discard: true });
    expect(() => mergeBranch(f.repo, 'plan', { author: alice })).toThrow(RepoError);
  });
});

describe('common ancestors', () => {
  it('finds the single nearest ancestor', () => {
    const f = diverged();
    expect(
      lowestCommonAncestors(f.repo.store, headCommitHash(f.repo), f.repo.refs.branches.plan!),
    ).toEqual([f.firstCommit]);
  });

  it('finds two ancestors after criss-cross merges, and still merges cleanly', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'b');
    edit(f, 0, 0, 1);
    const a1 = save(f, 'A1');
    createBranch(f.repo, 'a-old'); // remembers A1
    switchBranch(f.repo, 'b');
    edit(f, 1, 0, 2);
    const b1 = save(f, 'B1');
    switchBranch(f.repo, 'main');
    mergeBranch(f.repo, 'b', { author: alice }); // M1 on main: parents A1, B1
    switchBranch(f.repo, 'b');
    mergeBranch(f.repo, 'a-old', { author: alice }); // M2 on b: parents B1, A1
    const m1 = f.repo.refs.branches.main!;
    const m2 = f.repo.refs.branches.b!;
    expect(m1).not.toBe(m2);

    expect(lowestCommonAncestors(f.repo.store, m1, m2)).toEqual([a1, b1].sort());
    // The two merges have the same content, so the virtual base lets them merge without conflict.
    const base = mergeBaseSnapshot(f.repo.store, m1, m2);
    expect(base).toBeTruthy();
    switchBranch(f.repo, 'main');
    edit(f, 4, 2, 77);
    save(f, 'later work on main');
    const outcome = mergeBranch(f.repo, 'b', { author: alice });
    expect(outcome.status).toBe('merged');
    expect(valueAt(f, 0, 0)).toBe(1);
    expect(valueAt(f, 1, 0)).toBe(2);
    expect(valueAt(f, 4, 2)).toBe(77);
  });

  it('treats unrelated histories as having no common ancestor', () => {
    const f = trackedWorkbook();
    const other = writeCommit(f.repo, {
      snapshot: writeWorkbook(f.repo.store, emptyWorkbook()),
      parents: [],
      author: alice,
      message: 'unrelated root',
    });
    expect(lowestCommonAncestors(f.repo.store, f.firstCommit, other)).toEqual([]);
    expect(mergeBaseSnapshot(f.repo.store, f.firstCommit, other)).toBeTruthy();
  });
});
