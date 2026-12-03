import { describe, expect, it } from 'vitest';
import {
  commit,
  createBranch,
  currentBranch,
  deleteRows,
  getCell,
  getCommit,
  getSheet,
  getWorkingSnapshot,
  headCommitHash,
  insertRows,
  isDirty,
  log,
  mergeBranch,
  planRevert,
  revertCommit,
  setCell,
  switchBranch,
  updateWorking,
  verifyIntegrity,
  viewCommit,
  type Hash,
} from '../src/index';
import { alice, bob, trackedWorkbook, type Fixture } from './repo-fixture';

function edit(f: Fixture, row: number, col: number, value: number | string) {
  updateWorking(f.repo, (store, snap) =>
    setCell(store, snap, f.sheet.id, f.rows[row]!, f.cols[col]!, { value }),
  );
}
const save = (f: Fixture, message: string): Hash => commit(f.repo, { message, author: alice });
const valueAt = (f: Fixture, row: number, col: number) =>
  getCell(f.repo.store, getWorkingSnapshot(f.repo), f.sheet.id, f.rows[row]!, f.cols[col]!)?.value;
const snapshotOf = (f: Fixture, hash: Hash) => getCommit(f.repo.store, hash).snapshot;
const code = (fn: () => unknown) => {
  try {
    fn();
    return 'no error';
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
};

describe('revertCommit', () => {
  it('undoes the latest version by adding a new one, leaving history intact', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 500);
    const bad = save(f, 'Bad change');
    const before = headCommitHash(f.repo);
    expect(valueAt(f, 0, 0)).toBe(500);

    const outcome = revertCommit(f.repo, bad, { author: bob });
    expect(outcome.status).toBe('reverted');
    if (outcome.status !== 'reverted') return;

    const reverted = getCommit(f.repo.store, outcome.commit);
    expect(reverted.parents).toEqual([before]);
    expect(reverted.message).toBe('Revert "Bad change"');
    expect(reverted.body).toBe(`This undoes version ${bad.slice(0, 8)}.`);
    expect(reverted.author).toEqual({ name: 'Bob' });
    // Same content as before the bad change, but as a new version on top.
    expect(reverted.snapshot).toBe(snapshotOf(f, f.firstCommit));
    expect(valueAt(f, 0, 0)).toBe(100);
    expect(isDirty(f.repo)).toBe(false);
    expect(f.repo.refs.branches.main).toBe(outcome.commit);
    expect(log(f.repo.store, outcome.commit).map((e) => e.commit.message)).toEqual([
      'Revert "Bad change"',
      'Bad change',
      'Initial version',
    ]);
    expect(verifyIntegrity(f.repo).ok).toBe(true);
  });

  it('undoes an older version and keeps later work that does not overlap', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 111);
    const early = save(f, 'Early change');
    edit(f, 3, 2, 'later work');
    save(f, 'Later change');
    edit(f, 0, 1, 'also later');
    save(f, 'Even later');

    const outcome = revertCommit(f.repo, early, { author: alice });
    expect(outcome.status).toBe('reverted');
    expect(valueAt(f, 0, 0)).toBe(100);
    expect(valueAt(f, 3, 2)).toBe('later work');
    expect(valueAt(f, 0, 1)).toBe('also later');
  });

  it('reports a conflict when a later edit touched the same cell, and changes nothing', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 111);
    const early = save(f, 'Early change');
    edit(f, 0, 0, 222);
    save(f, 'Later change to the same cell');
    const refsBefore = structuredClone(f.repo.refs);

    const outcome = revertCommit(f.repo, early, { author: alice });
    expect(outcome.status).toBe('conflicts');
    if (outcome.status !== 'conflicts') return;
    expect(f.repo.refs).toEqual(refsBefore);
    expect(outcome.result.conflicts).toHaveLength(1);
    expect(outcome.result.conflicts[0]).toMatchObject({
      kind: 'cell',
      // The version being undone set 111; the cell is 222 now; undoing would restore 100.
      base: { value: 111 },
      ours: { value: 222 },
      theirs: { value: 100 },
    });

    const id = outcome.result.conflicts[0]!.id;
    const restore = revertCommit(f.repo, early, {
      author: alice,
      resolutions: { [id]: { choice: 'theirs' } },
    });
    expect(restore.status).toBe('reverted');
    expect(valueAt(f, 0, 0)).toBe(100);
  });

  it('lets you keep the later value when settling the conflict', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 111);
    const early = save(f, 'Early');
    edit(f, 0, 0, 222);
    save(f, 'Later');
    edit(f, 1, 0, 'untouched elsewhere');
    save(f, 'Unrelated');
    const open = planRevert(f.repo, early);
    if (open.type !== 'revert') throw new Error('expected a revert plan');
    const id = open.result.conflicts[0]!.id;
    const result = revertCommit(f.repo, early, {
      author: alice,
      resolutions: { [id]: { choice: 'ours' } },
    });
    // Keeping "ours" leaves nothing to undo, so no empty version is created.
    expect(result.status).toBe('no-changes');
    expect(valueAt(f, 0, 0)).toBe(222);
  });

  it('undoing a version that inserted a row removes it, unless later work edited that row', () => {
    const f = trackedWorkbook();
    const newRow = 'ROW00000000000000000000001';
    updateWorking(f.repo, (store, snap) => {
      const withRow = insertRows(store, snap, f.sheet.id, 2, [newRow]);
      return setCell(store, withRow, f.sheet.id, newRow, f.cols[0]!, { value: 'new' });
    });
    const inserted = save(f, 'Add a row');
    edit(f, 4, 1, 'elsewhere');
    save(f, 'Edit elsewhere');
    const clean = planRevert(f.repo, inserted);
    expect(clean.type === 'revert' && clean.result.unresolved).toBe(0);

    updateWorking(f.repo, (store, snap) =>
      setCell(store, snap, f.sheet.id, newRow, f.cols[1]!, { value: 'later edit in the new row' }),
    );
    save(f, 'Edit the new row');
    const blocked = revertCommit(f.repo, inserted, { author: alice });
    expect(blocked.status).toBe('conflicts');
    if (blocked.status !== 'conflicts') return;
    expect(blocked.result.conflicts[0]).toMatchObject({ kind: 'axis-edit-delete', axisId: newRow });

    const id = blocked.result.conflicts[0]!.id;
    const gone = revertCommit(f.repo, inserted, {
      author: alice,
      resolutions: { [id]: { choice: 'delete' } },
    });
    expect(gone.status).toBe('reverted');
    expect(getSheet(f.repo.store, getWorkingSnapshot(f.repo), f.sheet.id).rows).not.toContain(
      newRow,
    );
  });

  it('undoes a row deletion by bringing the row back with its contents', () => {
    const f = trackedWorkbook();
    updateWorking(f.repo, (store, snap) => deleteRows(store, snap, f.sheet.id, [f.rows[0]!]));
    const deleted = save(f, 'Delete the first row');
    expect(getSheet(f.repo.store, getWorkingSnapshot(f.repo), f.sheet.id).rows).not.toContain(
      f.rows[0],
    );
    expect(revertCommit(f.repo, deleted, { author: alice }).status).toBe('reverted');
    expect(getSheet(f.repo.store, getWorkingSnapshot(f.repo), f.sheet.id).rows).toEqual(f.rows);
    expect(valueAt(f, 0, 0)).toBe(100);
  });

  it('undoes a merge by restoring the scenario it was merged into', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'plan');
    edit(f, 0, 0, 1);
    save(f, 'main work');
    switchBranch(f.repo, 'plan');
    edit(f, 1, 0, 2);
    save(f, 'plan work');
    switchBranch(f.repo, 'main');
    const before = headCommitHash(f.repo);
    const merged = mergeBranch(f.repo, 'plan', { author: alice });
    if (merged.status !== 'merged') throw new Error('expected a merge');
    expect(valueAt(f, 1, 0)).toBe(2);

    const outcome = revertCommit(f.repo, merged.commit, { author: alice });
    expect(outcome.status).toBe('reverted');
    expect(valueAt(f, 1, 0)).toBe(200); // plan's edit is gone
    expect(valueAt(f, 0, 0)).toBe(1); // main's own work stays
    if (outcome.status === 'reverted') {
      expect(getCommit(f.repo.store, outcome.commit).snapshot).toBe(snapshotOf(f, before));
    }
    expect(code(() => planRevert(f.repo, merged.commit, { parent: 5 }))).toBe('INVALID_PARENT');
  });

  it('does nothing when a version was already undone', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 9);
    const change = save(f, 'Change');
    expect(revertCommit(f.repo, change, { author: alice }).status).toBe('reverted');
    const tip = headCommitHash(f.repo);
    expect(revertCommit(f.repo, change, { author: alice })).toEqual({ status: 'no-changes' });
    expect(headCommitHash(f.repo)).toBe(tip);
  });

  it('P9: undoing an undo restores the original state', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 9);
    const change = save(f, 'Change');
    edit(f, 2, 2, 'later');
    save(f, 'More work');
    const original = getWorkingSnapshot(f.repo);

    const undo = revertCommit(f.repo, change, { author: alice });
    if (undo.status !== 'reverted') throw new Error('expected a revert');
    expect(getWorkingSnapshot(f.repo)).not.toBe(original);
    const redo = revertCommit(f.repo, undo.commit, { author: alice });
    expect(redo.status).toBe('reverted');
    expect(getWorkingSnapshot(f.repo)).toBe(original);
  });

  it('refuses the first version, unknown history, unsaved changes and the read-only view', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 9);
    const change = save(f, 'Change');
    createBranch(f.repo, 'other');
    switchBranch(f.repo, 'other');
    edit(f, 1, 1, 9);
    const elsewhere = save(f, 'Only on other');
    switchBranch(f.repo, 'main');

    expect(code(() => revertCommit(f.repo, f.firstCommit, { author: alice }))).toBe(
      'CANNOT_REVERT_ROOT',
    );
    expect(code(() => revertCommit(f.repo, elsewhere, { author: alice }))).toBe('NOT_IN_HISTORY');
    edit(f, 3, 2, 1);
    expect(code(() => revertCommit(f.repo, change, { author: alice }))).toBe('DIRTY_WORKING_TREE');
    viewCommit(f.repo, change, { discard: true });
    expect(currentBranch(f.repo)).toBeNull();
    expect(code(() => revertCommit(f.repo, change, { author: alice }))).toBe('DETACHED_HEAD');
  });
});
