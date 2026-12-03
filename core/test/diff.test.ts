import { describe, expect, it } from 'vitest';
import {
  addSheet,
  applyDiff,
  cellKey,
  commit,
  createBranch,
  createSequentialIdGenerator,
  createSheetData,
  DiffApplyError,
  deleteRows,
  diffBranches,
  diffCommits,
  diffSnapshots,
  diffStats,
  emptyWorkbook,
  getWorkingSnapshot,
  insertRows,
  isEmptyDiff,
  MemoryObjectStore,
  moveRows,
  renameSheet,
  setCell,
  setNamedRange,
  switchBranch,
  updateWorking,
  diffWorkingTree,
  writeWorkbook,
  type ObjectStore,
  type SheetModification,
} from '../src/index';
import { alice, trackedWorkbook } from './repo-fixture';

function modified(diff: ReturnType<typeof diffSnapshots>): SheetModification {
  const sheet = diff.sheets[0];
  if (!sheet || sheet.kind !== 'modified') throw new Error('expected a modified sheet');
  return sheet;
}

function setup(rowCount = 6, colCount = 3) {
  const newId = createSequentialIdGenerator('Q');
  const sheet = createSheetData('Budget', rowCount, colCount, newId);
  sheet.rows.forEach((r, i) => {
    sheet.cells[cellKey(r, sheet.cols[0]!)] = { value: i * 10 };
  });
  const store = new MemoryObjectStore();
  const base = writeWorkbook(store, { ...emptyWorkbook(), sheets: [sheet] });
  return { newId, sheet, store, base };
}

describe('cell diff', () => {
  it('identical snapshots give an empty diff', () => {
    const { store, base } = setup();
    expect(isEmptyDiff(diffSnapshots(store, base, base))).toBe(true);
  });

  it('reports changed, added and removed cells with before and after', () => {
    const { store, base, sheet } = setup();
    const [r0, r1, r2] = sheet.rows as [string, string, string];
    const c0 = sheet.cols[0]!;
    const c1 = sheet.cols[1]!;
    let next = setCell(store, base, sheet.id, r0, c0, { value: 999 });
    next = setCell(store, next, sheet.id, r1, c1, { value: 'new' });
    next = setCell(store, next, sheet.id, r2, c0, null);

    const cells = modified(diffSnapshots(store, base, next)).cells;
    const byKey = Object.fromEntries(cells.map((c) => [cellKey(c.rowId, c.colId), c]));
    expect(byKey[cellKey(r0, c0)]).toMatchObject({
      kind: 'changed',
      before: { value: 0 },
      after: { value: 999 },
      structural: false,
      fields: { value: true, formula: 'none' },
    });
    expect(byKey[cellKey(r1, c1)]).toMatchObject({ kind: 'added', before: null });
    expect(byKey[cellKey(r2, c0)]).toMatchObject({ kind: 'removed', after: null });
    expect(cells).toHaveLength(3);
  });

  it('flags a formula replaced by a typed-in value, and the reverse', () => {
    const { store, base, sheet } = setup();
    const [r, c] = [sheet.rows[0]!, sheet.cols[1]!];
    const formula = { t: 'num', v: 1 };
    const withFormula = setCell(store, base, sheet.id, r, c, { value: null, formula });
    const overwritten = setCell(store, withFormula, sheet.id, r, c, { value: 42 });

    const down = modified(diffSnapshots(store, withFormula, overwritten)).cells[0]!;
    expect(down.fields).toEqual({ value: true, formula: 'removed', format: false, note: false });
    expect(diffStats(diffSnapshots(store, withFormula, overwritten)).formulasOverwritten).toBe(1);

    const up = modified(diffSnapshots(store, overwritten, withFormula)).cells[0]!;
    expect(up.fields.formula).toBe('added');

    const edited = setCell(store, withFormula, sheet.id, r, c, {
      value: null,
      formula: { t: 'num', v: 2 },
    });
    expect(modified(diffSnapshots(store, withFormula, edited)).cells[0]!.fields.formula).toBe(
      'edited',
    );
  });

  it('separates format-only and note-only changes from value changes', () => {
    const { store, base, sheet } = setup();
    const [r, c] = [sheet.rows[1]!, sheet.cols[0]!];
    const formatted = setCell(store, base, sheet.id, r, c, { value: 10, format: '0.00' });
    expect(modified(diffSnapshots(store, base, formatted)).cells[0]!.fields).toEqual({
      value: false,
      formula: 'none',
      format: true,
      note: false,
    });
    const noted = setCell(store, formatted, sheet.id, r, c, {
      value: 10,
      format: '0.00',
      note: 'check',
    });
    expect(modified(diffSnapshots(store, formatted, noted)).cells[0]!.fields.note).toBe(true);
  });
});

describe('structural diff', () => {
  it('inserting rows reports structure changes and zero cell edits (no false positives)', () => {
    const { store, base, sheet, newId } = setup(100, 3);
    const ids = Array.from({ length: 50 }, () => newId());
    const next = insertRows(store, base, sheet.id, 10, ids);
    const change = modified(diffSnapshots(store, base, next));
    expect(change.rows?.inserted).toEqual(ids);
    expect(change.rows?.deleted).toEqual([]);
    expect(change.rows?.moved).toEqual([]);
    expect(change.cells).toEqual([]);
    expect(diffStats(diffSnapshots(store, base, next))).toMatchObject({
      rowsInserted: 50,
      cellsChanged: 0,
      cellsStructural: 0,
    });
  });

  it('cells that come with an inserted row are marked structural', () => {
    const { store, base, sheet, newId } = setup();
    const rowId = newId();
    let next = insertRows(store, base, sheet.id, 0, [rowId]);
    next = setCell(store, next, sheet.id, rowId, sheet.cols[0]!, { value: 'hello' });
    const change = modified(diffSnapshots(store, base, next));
    expect(change.cells).toHaveLength(1);
    expect(change.cells[0]).toMatchObject({ kind: 'added', structural: true });
    expect(diffStats(diffSnapshots(store, base, next))).toMatchObject({
      cellsChanged: 0,
      cellsStructural: 1,
    });
  });

  it('deleting rows reports the deletion and marks the vanished cells structural', () => {
    const { store, base, sheet } = setup();
    const gone = sheet.rows[2]!;
    const next = deleteRows(store, base, sheet.id, [gone]);
    const change = modified(diffSnapshots(store, base, next));
    expect(change.rows?.deleted).toEqual([gone]);
    expect(change.cells).toHaveLength(1);
    expect(change.cells[0]).toMatchObject({
      rowId: gone,
      kind: 'removed',
      structural: true,
      before: { value: 20 },
    });
    expect(diffStats(diffSnapshots(store, base, next)).cellsChanged).toBe(0);
  });

  it('a moved row is one move, not a pile of edits', () => {
    const { store, base, sheet } = setup(8, 3);
    const moving = sheet.rows[1]!;
    const next = moveRows(store, base, sheet.id, [moving], 6);
    const change = modified(diffSnapshots(store, base, next));
    expect(change.rows?.moved).toEqual([moving]);
    expect(change.rows?.inserted).toEqual([]);
    expect(change.cells).toEqual([]);
  });

  it('moving several rows reports the smaller set as moved', () => {
    const { store, base, sheet } = setup(8, 3);
    // Move rows 0..2 to the end: the other five keep their order, so three rows count as moved.
    const block = sheet.rows.slice(0, 3);
    const next = moveRows(store, base, sheet.id, block, 5);
    expect(modified(diffSnapshots(store, base, next)).rows?.moved).toEqual(block);
  });

  it('reports sheet renames, additions, removals and reordering', () => {
    const { store, base, sheet, newId } = setup();
    const other = createSheetData('Other', 2, 2, newId);
    const withOther = addSheet(store, base, other);
    const added = diffSnapshots(store, base, withOther);
    expect(added.sheets).toEqual([{ kind: 'added', sheetId: other.id, sheet: other }]);
    expect(added.sheetOrder).toEqual({ before: [sheet.id], after: [sheet.id, other.id] });

    const removed = diffSnapshots(store, withOther, base);
    expect(removed.sheets[0]).toMatchObject({ kind: 'removed', sheetId: other.id });

    const renamed = renameSheet(store, base, sheet.id, 'Renamed');
    expect(modified(diffSnapshots(store, base, renamed)).name).toEqual({
      before: 'Budget',
      after: 'Renamed',
    });
    expect(diffStats(diffSnapshots(store, base, renamed)).sheetsRenamed).toBe(1);
  });

  it('regression: a stored JSON null is different from an absent key', () => {
    const { store, base } = setup();
    const snapshot = store.get(base);
    if (snapshot?.type !== 'snapshot') throw new Error('expected snapshot');
    const withNull = store.put({ ...snapshot, namedRanges: { '': null } });
    const diff = diffSnapshots(store, base, withNull);
    expect(diff.namedRanges).toEqual([{ key: '', kind: 'added', before: null, after: null }]);
    expect(applyDiff(store, base, diff)).toBe(withNull);
    expect(applyDiff(store, withNull, diffSnapshots(store, withNull, base))).toBe(base);
  });

  it('reports named range changes', () => {
    const { store, base } = setup();
    const withName = setNamedRange(store, base, 'rate', { sheet: 'x' });
    expect(diffSnapshots(store, base, withName).namedRanges).toEqual([
      { key: 'rate', kind: 'added', before: null, after: { sheet: 'x' } },
    ]);
    expect(diffSnapshots(store, withName, base).namedRanges).toEqual([
      { key: 'rate', kind: 'removed', before: { sheet: 'x' }, after: null },
    ]);
    const changed = setNamedRange(store, withName, 'rate', { sheet: 'y' });
    expect(diffSnapshots(store, withName, changed).namedRanges).toEqual([
      { key: 'rate', kind: 'changed', before: { sheet: 'x' }, after: { sheet: 'y' } },
    ]);
  });
});

describe('applying diffs', () => {
  it('refuses to apply a diff to the wrong base', () => {
    const { store, base, sheet } = setup();
    const [r, c] = [sheet.rows[0]!, sheet.cols[0]!];
    const edited = setCell(store, base, sheet.id, r, c, { value: 1 });
    const diff = diffSnapshots(store, base, edited);
    const elsewhere = setCell(store, base, sheet.id, r, c, { value: 2 });
    expect(() => applyDiff(store, elsewhere, diff)).toThrow(DiffApplyError);
    const shifted = insertRows(store, base, sheet.id, 0, ['ZZZZZZZZZZZZZZZZZZZZZZZZZZ']);
    const moveDiff = diffSnapshots(
      store,
      base,
      moveRows(store, base, sheet.id, [sheet.rows[0]!], 3),
    );
    expect(() => applyDiff(store, shifted, moveDiff)).toThrow(DiffApplyError);
  });

  it('only reads what changed: a one-cell edit in a large sheet touches few objects', () => {
    const { store, base, sheet } = setup(500, 6);
    sheet.rows.forEach((r) =>
      sheet.cols.forEach((c, i) => (sheet.cells[cellKey(r, c)] = { value: i })),
    );
    const big = writeWorkbook(store, { ...emptyWorkbook(), sheets: [sheet] });
    const edited = setCell(store, big, sheet.id, sheet.rows[250]!, sheet.cols[3]!, { value: 'x' });

    let reads = 0;
    const counting: ObjectStore = {
      put: (o) => store.put(o),
      get: (h) => {
        reads++;
        return store.get(h);
      },
      has: (h) => store.has(h),
      get size() {
        return store.size;
      },
      hashes: () => store.hashes(),
    };
    expect(base).not.toBe(big);
    const diff = diffSnapshots(counting, big, edited);
    expect(modified(diff).cells).toHaveLength(1);
    // snapshots (2) + sheets (2) + buckets (2) + rows (2) + cells (2), not 3000 cells.
    expect(reads).toBeLessThan(20);
  });
});

describe('diffs from repository state', () => {
  it('compares the working tree, commits and branches', () => {
    const f = trackedWorkbook();
    const [r, c] = [f.rows[0]!, f.cols[0]!];
    expect(isEmptyDiff(diffWorkingTree(f.repo))).toBe(true);

    createBranch(f.repo, 'plan');
    switchBranch(f.repo, 'plan');
    updateWorking(f.repo, (store, snap) => setCell(store, snap, f.sheet.id, r, c, { value: 150 }));
    expect(modified(diffWorkingTree(f.repo)).cells[0]).toMatchObject({
      before: { value: 100 },
      after: { value: 150 },
    });

    const saved = commit(f.repo, { message: 'raise', author: alice });
    expect(isEmptyDiff(diffWorkingTree(f.repo))).toBe(true);
    expect(modified(diffCommits(f.repo.store, f.firstCommit, saved)).cells).toHaveLength(1);
    expect(modified(diffBranches(f.repo, 'main', 'plan')).cells[0]!.after).toEqual({ value: 150 });
    expect(() => diffBranches(f.repo, 'main', 'missing')).toThrow(/not found/);
    expect(getWorkingSnapshot(f.repo)).toBeTruthy();
  });
});
