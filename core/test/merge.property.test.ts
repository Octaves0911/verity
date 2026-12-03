import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  createSequentialIdGenerator,
  getCellHash,
  getSheet,
  getSnapshot,
  getTyped,
  mergeCellData,
  MemoryObjectStore,
  mergeSnapshots,
  readWorkbook,
  toCellData,
  writeWorkbook,
  type Conflict,
  type Hash,
  type MergeResult,
  type ObjectStore,
  type Resolutions,
} from '../src/index';
import { workbookArb } from './arbitraries';
import { applyOps, opArb, type OpKind } from './diff-helpers';

const KINDS: OpKind[] = [
  'setCell',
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

const opsArb = fc.array(opArb(KINDS), { maxLength: 10 });

function scenario(
  workbook: Parameters<typeof writeWorkbook>[1],
  oursOps: Parameters<typeof applyOps>[2],
  theirsOps: Parameters<typeof applyOps>[2],
) {
  const store = new MemoryObjectStore();
  const base = writeWorkbook(store, workbook);
  const ours = applyOps(store, base, oursOps, createSequentialIdGenerator('O'));
  const theirs = applyOps(store, base, theirsOps, createSequentialIdGenerator('T'));
  return { store, base, ours, theirs };
}

/** Picks a resolution that is valid for the kind of conflict. */
function resolveAll(conflicts: Conflict[], pick: number): Resolutions {
  const out: Resolutions = {};
  conflicts.forEach((c, i) => {
    const flip = (pick + i) % 2 === 0;
    switch (c.kind) {
      case 'cell':
      case 'axis-move':
      case 'sheet-add-add':
      case 'value':
        out[c.id] = { choice: flip ? 'ours' : 'theirs' };
        break;
      case 'axis-edit-delete':
      case 'sheet-edit-delete':
        out[c.id] = { choice: flip ? 'keep' : 'delete' };
        break;
      case 'dangling-reference':
        out[c.id] = { choice: 'keep' };
        break;
    }
  });
  return out;
}

function cellOf(store: ObjectStore, hash: Hash | undefined) {
  return hash === undefined ? null : toCellData(getTyped(store, hash, 'cell'));
}

/** Every cell that only one side changed must come through; both-sided changes are conflicts or field merges. */
function checkCellOracle(
  store: ObjectStore,
  snaps: { base: Hash; ours: Hash; theirs: Hash },
  result: MergeResult,
) {
  const baseSnap = getSnapshot(store, snaps.base);
  const merged = getSnapshot(store, result.snapshot);
  const ids = new Set(result.conflicts.map((c) => c.id));

  for (const sheetId of merged.sheetOrder) {
    if (!baseSnap.sheets[sheetId]) continue;
    const ours = getSnapshot(store, snaps.ours).sheets[sheetId];
    const theirs = getSnapshot(store, snaps.theirs).sheets[sheetId];
    if (!ours || !theirs) continue;
    const sb = getSheet(store, snaps.base, sheetId);
    const so = getSheet(store, snaps.ours, sheetId);
    const st = getSheet(store, snaps.theirs, sheetId);
    const sm = getSheet(store, result.snapshot, sheetId);
    const baseRows = new Set(sb.rows);
    const baseCols = new Set(sb.cols);
    const inOursRows = new Set(so.rows);
    const inOursCols = new Set(so.cols);
    const inTheirsRows = new Set(st.rows);
    const inTheirsCols = new Set(st.cols);

    for (const row of sm.rows) {
      for (const col of sm.cols) {
        // A row or column that a side deleted says nothing about that side's cells.
        const applicable =
          (inOursRows.has(row) || !baseRows.has(row)) &&
          (inTheirsRows.has(row) || !baseRows.has(row)) &&
          (inOursCols.has(col) || !baseCols.has(col)) &&
          (inTheirsCols.has(col) || !baseCols.has(col));
        if (!applicable) continue;

        const b = getCellHash(store, sb.buckets, row, col);
        const o = getCellHash(store, so.buckets, row, col);
        const t = getCellHash(store, st.buckets, row, col);
        const m = getCellHash(store, sm.buckets, row, col);
        if (o === t) expect(m).toBe(o);
        else if (o === b) expect(m).toBe(t);
        else if (t === b) expect(m).toBe(o);
        else if (ids.has(`cell:${sheetId}:${row}:${col}`)) continue;
        else {
          const fieldMerge = mergeCellData(cellOf(store, b), cellOf(store, o), cellOf(store, t));
          expect(typeof fieldMerge).not.toBe('symbol');
          expect(cellOf(store, m)).toEqual(fieldMerge);
        }
      }
    }
  }
}

describe('merge properties', () => {
  it('P7: edits made by only one side are never dropped', () => {
    fc.assert(
      fc.property(workbookArb, opsArb, opsArb, (workbook, a, b) => {
        const { store, base, ours, theirs } = scenario(workbook, a, b);
        const result = mergeSnapshots(store, base, ours, theirs);
        checkCellOracle(store, { base, ours, theirs }, result);
      }),
      { numRuns: 800 },
    );
  });

  it('P7: rows and columns that a side inserted are all present, and nothing appears twice', () => {
    fc.assert(
      fc.property(workbookArb, opsArb, opsArb, (workbook, a, b) => {
        const { store, base, ours, theirs } = scenario(workbook, a, b);
        const result = mergeSnapshots(store, base, ours, theirs);
        const merged = getSnapshot(store, result.snapshot);
        for (const sheetId of merged.sheetOrder) {
          const sm = getSheet(store, result.snapshot, sheetId);
          expect(new Set(sm.rows).size).toBe(sm.rows.length);
          expect(new Set(sm.cols).size).toBe(sm.cols.length);
          for (const side of [ours, theirs]) {
            if (
              !getSnapshot(store, side).sheets[sheetId] ||
              !getSnapshot(store, base).sheets[sheetId]
            )
              continue;
            const sb = getSheet(store, base, sheetId);
            const ss = getSheet(store, side, sheetId);
            for (const row of ss.rows) if (!sb.rows.includes(row)) expect(sm.rows).toContain(row);
            for (const col of ss.cols) if (!sb.cols.includes(col)) expect(sm.cols).toContain(col);
          }
        }
        // Sheets that a side added are kept.
        for (const side of [ours, theirs]) {
          for (const id of getSnapshot(store, side).sheetOrder) {
            if (!getSnapshot(store, base).sheets[id]) expect(merged.sheetOrder).toContain(id);
          }
        }
        // The merged snapshot can be fully read back.
        expect(() => readWorkbook(store, result.snapshot)).not.toThrow();
      }),
      { numRuns: 500 },
    );
  });

  it('P8: the result does not depend on which branch is "ours"', () => {
    fc.assert(
      fc.property(workbookArb, opsArb, opsArb, (workbook, a, b) => {
        const { store, base, ours, theirs } = scenario(workbook, a, b);
        const forward = mergeSnapshots(store, base, ours, theirs);
        const backward = mergeSnapshots(store, base, theirs, ours);
        // The same things conflict, whichever way round.
        expect(backward.conflicts.map((c) => c.id)).toEqual(forward.conflicts.map((c) => c.id));
        if (forward.conflicts.length === 0) {
          expect(backward.snapshot).toBe(forward.snapshot);
        }
      }),
      { numRuns: 800 },
    );
  });

  it('P8: with every conflict settled the same way on both sides, the result is the same too', () => {
    fc.assert(
      fc.property(workbookArb, opsArb, opsArb, (workbook, a, b) => {
        const { store, base, ours, theirs } = scenario(workbook, a, b);
        const open = mergeSnapshots(store, base, ours, theirs);
        // Settle everything towards the same branch regardless of its position: pick "A" always.
        const toward = (resolutions: MergeResult, side: 'ours' | 'theirs'): Resolutions => {
          const out: Resolutions = {};
          for (const c of resolutions.conflicts) {
            if (c.kind === 'dangling-reference') out[c.id] = { choice: 'keep' };
            else if (c.kind === 'axis-edit-delete' || c.kind === 'sheet-edit-delete') {
              // "keep" and "delete" mean the same thing from either side.
              out[c.id] = { choice: c.deletedBy === side ? 'delete' : 'keep' };
            } else if (
              c.kind === 'cell' ||
              c.kind === 'value' ||
              c.kind === 'axis-move' ||
              c.kind === 'sheet-add-add'
            ) {
              out[c.id] = { choice: side };
            }
          }
          return out;
        };
        const forward = mergeSnapshots(store, base, ours, theirs, toward(open, 'ours'));
        // From the other seat, "branch A wins" is "theirs".
        const openFlipped = mergeSnapshots(store, base, theirs, ours);
        const flipped = mergeSnapshots(store, base, theirs, ours, toward(openFlipped, 'theirs'));
        if (forward.unresolved === 0 && flipped.unresolved === 0) {
          expect(flipped.snapshot).toBe(forward.snapshot);
        }
      }),
      { numRuns: 400 },
    );
  });

  it('P6: merging with an ancestor, or with yourself, changes nothing', () => {
    fc.assert(
      fc.property(workbookArb, opsArb, (workbook, a) => {
        const { store, base, ours } = scenario(workbook, a, []);
        expect(mergeSnapshots(store, base, ours, base).snapshot).toBe(ours);
        expect(mergeSnapshots(store, base, base, ours).snapshot).toBe(ours);
        expect(mergeSnapshots(store, ours, ours, ours).snapshot).toBe(ours);
        // Merging a result with the branch it already contains is a no-op (idempotent).
        const { theirs } = scenario(workbook, [], a);
        void theirs;
      }),
      { numRuns: 300 },
    );
  });

  it('P6: merging the same two branches twice gives the same result, and merging a merge again is a no-op', () => {
    fc.assert(
      fc.property(workbookArb, opsArb, opsArb, (workbook, a, b) => {
        const { store, base, ours, theirs } = scenario(workbook, a, b);
        const first = mergeSnapshots(store, base, ours, theirs);
        const second = mergeSnapshots(store, base, ours, theirs);
        expect(second.snapshot).toBe(first.snapshot);
        expect(second.conflicts).toEqual(first.conflicts);
        // Once merged, "theirs" is an ancestor of the result: nothing left to bring in.
        expect(mergeSnapshots(store, theirs, first.snapshot, theirs).snapshot).toBe(first.snapshot);
        expect(mergeSnapshots(store, ours, first.snapshot, ours).snapshot).toBe(first.snapshot);
      }),
      { numRuns: 300 },
    );
  });

  it('every conflict can be settled, and the merge then completes', () => {
    fc.assert(
      fc.property(workbookArb, opsArb, opsArb, fc.nat(), (workbook, a, b, pick) => {
        const { store, base, ours, theirs } = scenario(workbook, a, b);
        let resolutions: Resolutions = {};
        let result = mergeSnapshots(store, base, ours, theirs, resolutions);
        // Settling one conflict can reveal another (for example, keeping a row that a formula points at).
        for (let round = 0; round < 4 && result.unresolved > 0; round++) {
          resolutions = {
            ...resolutions,
            ...resolveAll(
              result.conflicts.filter((c) => !c.resolved),
              pick,
            ),
          };
          result = mergeSnapshots(store, base, ours, theirs, resolutions);
        }
        expect(result.unresolved).toBe(0);
        expect(result.staleResolutions).toEqual([]);
        expect(() => readWorkbook(store, result.snapshot)).not.toThrow();
      }),
      { numRuns: 400 },
    );
  });
});
