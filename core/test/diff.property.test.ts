import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyDiff,
  createSequentialIdGenerator,
  diffAxis,
  diffSnapshots,
  diffStats,
  invertDiff,
  isEmptyDiff,
  longestIncreasingSubsequence,
  MemoryObjectStore,
  writeWorkbook,
} from '../src/index';
import { workbookArb } from './arbitraries';
import { applyOps, INSERT_DELETE_KINDS, opArb, STRUCTURE_KINDS, type OpKind } from './diff-helpers';

const ALL_KINDS: OpKind[] = [
  'setCell',
  'setCell',
  'setCell',
  'clearCell',
  'insR',
  'insC',
  'delR',
  'delC',
  'movR',
  'movC',
  'rename',
  'addSheet',
  'delSheet',
  'reorder',
  'namedRange',
];

describe('diff properties', () => {
  it('P3: applying diff(a, b) to a yields b', () => {
    fc.assert(
      fc.property(workbookArb, fc.array(opArb(ALL_KINDS), { maxLength: 15 }), (workbook, ops) => {
        const store = new MemoryObjectStore();
        const a = writeWorkbook(store, workbook);
        const b = applyOps(store, a, ops, createSequentialIdGenerator('X'));
        const diff = diffSnapshots(store, a, b);
        expect(applyDiff(store, a, diff)).toBe(b);
      }),
      { numRuns: 500 },
    );
  });

  it('P3: also holds for two unrelated workbooks', () => {
    fc.assert(
      fc.property(workbookArb, workbookArb, (x, y) => {
        const store = new MemoryObjectStore();
        const a = writeWorkbook(store, x);
        const b = writeWorkbook(store, y);
        expect(applyDiff(store, a, diffSnapshots(store, a, b))).toBe(b);
      }),
      { numRuns: 300 },
    );
  });

  it('P4: diff(a, a) is empty, and diff(a, b) and diff(b, a) are inverses', () => {
    fc.assert(
      fc.property(workbookArb, fc.array(opArb(ALL_KINDS), { maxLength: 15 }), (workbook, ops) => {
        const store = new MemoryObjectStore();
        const a = writeWorkbook(store, workbook);
        const b = applyOps(store, a, ops, createSequentialIdGenerator('Y'));

        expect(isEmptyDiff(diffSnapshots(store, a, a))).toBe(true);
        expect(isEmptyDiff(diffSnapshots(store, b, b))).toBe(true);

        const forward = diffSnapshots(store, a, b);
        const backward = diffSnapshots(store, b, a);
        expect(invertDiff(forward)).toEqual(backward);
        expect(invertDiff(backward)).toEqual(forward);
        // Applying the backward diff to b restores a.
        expect(applyDiff(store, b, backward)).toBe(a);
        // A diff is empty exactly when the snapshots are the same object.
        expect(isEmptyDiff(forward)).toBe(a === b);
      }),
      { numRuns: 500 },
    );
  });

  it('P5: inserting or deleting rows and columns creates no diff entries for untouched cells', () => {
    fc.assert(
      fc.property(
        workbookArb,
        fc.array(opArb(INSERT_DELETE_KINDS), { maxLength: 15 }),
        (workbook, ops) => {
          const store = new MemoryObjectStore();
          const a = writeWorkbook(store, workbook);
          const b = applyOps(store, a, ops, createSequentialIdGenerator('Z'));
          const diff = diffSnapshots(store, a, b);

          for (const sheet of diff.sheets) {
            if (sheet.kind !== 'modified') continue;
            const touchedRows = new Set([
              ...(sheet.rows?.inserted ?? []),
              ...(sheet.rows?.deleted ?? []),
            ]);
            const touchedCols = new Set([
              ...(sheet.cols?.inserted ?? []),
              ...(sheet.cols?.deleted ?? []),
            ]);
            // Surviving order is untouched, so nothing counts as moved.
            expect(sheet.rows?.moved ?? []).toEqual([]);
            expect(sheet.cols?.moved ?? []).toEqual([]);
            // Every cell entry belongs to a row or column that was inserted or deleted.
            for (const cell of sheet.cells) {
              expect(cell.structural).toBe(true);
              expect(touchedRows.has(cell.rowId) || touchedCols.has(cell.colId)).toBe(true);
            }
          }
          expect(diffStats(diff).cellsChanged).toBe(0);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('P5: moving rows and columns creates no cell entries at all', () => {
    fc.assert(
      fc.property(
        workbookArb,
        fc.array(opArb(['movR', 'movC']), { maxLength: 10 }),
        (workbook, ops) => {
          const store = new MemoryObjectStore();
          const a = writeWorkbook(store, workbook);
          const b = applyOps(store, a, ops, createSequentialIdGenerator('M'));
          for (const sheet of diffSnapshots(store, a, b).sheets) {
            if (sheet.kind === 'modified') expect(sheet.cells).toEqual([]);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('structure-only edits never report inserted or deleted IDs that are not real', () => {
    fc.assert(
      fc.property(
        workbookArb,
        fc.array(opArb(STRUCTURE_KINDS), { maxLength: 12 }),
        (workbook, ops) => {
          const store = new MemoryObjectStore();
          const a = writeWorkbook(store, workbook);
          const b = applyOps(store, a, ops, createSequentialIdGenerator('S'));
          for (const sheet of diffSnapshots(store, a, b).sheets) {
            if (sheet.kind !== 'modified') continue;
            for (const axis of [sheet.rows, sheet.cols]) {
              if (!axis) continue;
              const before = new Set(axis.before);
              const after = new Set(axis.after);
              expect(axis.inserted.every((id) => !before.has(id) && after.has(id))).toBe(true);
              expect(axis.deleted.every((id) => before.has(id) && !after.has(id))).toBe(true);
              expect(axis.moved.every((id) => before.has(id) && after.has(id))).toBe(true);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('axis helpers', () => {
  it('longestIncreasingSubsequence matches a brute-force answer', () => {
    const brute = (seq: number[]): number => {
      let best = 0;
      for (let mask = 0; mask < 1 << seq.length; mask++) {
        let last = -Infinity;
        let ok = true;
        let count = 0;
        for (let i = 0; i < seq.length && ok; i++) {
          if (mask & (1 << i)) {
            if (seq[i]! <= last) ok = false;
            last = seq[i]!;
            count++;
          }
        }
        if (ok) best = Math.max(best, count);
      }
      return best;
    };
    fc.assert(
      fc.property(fc.uniqueArray(fc.nat(50), { maxLength: 10 }), (seq) => {
        const indexes = longestIncreasingSubsequence(seq);
        expect(indexes.length).toBe(brute(seq));
        for (let i = 1; i < indexes.length; i++) {
          expect(indexes[i]).toBeGreaterThan(indexes[i - 1]!);
          expect(seq[indexes[i]!]).toBeGreaterThan(seq[indexes[i - 1]!]!);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('diffAxis is symmetric under inversion', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.nat(30), { maxLength: 12 }),
        fc.uniqueArray(fc.nat(30), { maxLength: 12 }),
        (x, y) => {
          const a = x.map(String);
          const b = y.map(String);
          const forward = diffAxis(a, b);
          const backward = diffAxis(b, a);
          expect(forward === null).toBe(backward === null);
          if (forward && backward) {
            expect(new Set(forward.inserted)).toEqual(new Set(backward.deleted));
            expect(new Set(forward.deleted)).toEqual(new Set(backward.inserted));
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
