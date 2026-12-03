import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addSheet,
  cellKey,
  createSequentialIdGenerator,
  createSheetData,
  deleteCols,
  deleteRows,
  emptyWorkbook,
  getCell,
  getSheet,
  insertRows,
  MemoryObjectStore,
  moveRows,
  readWorkbook,
  renameSheet,
  setCell,
  sheetCellKeys,
  writeWorkbook,
  type WorkbookData,
} from '../src/index';
import { workbookArb } from './arbitraries';

/** Recursively rebuilds objects with reversed key order, to prove hashing ignores key order. */
function reverseKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reverseKeys) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).reverse()) {
      Object.defineProperty(out, key, {
        value: reverseKeys((value as Record<string, unknown>)[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out as T;
  }
  return value;
}

describe('object store and workbook', () => {
  it('P1: serialize then deserialize returns an identical snapshot with an identical hash', () => {
    fc.assert(
      fc.property(workbookArb, (workbook) => {
        const store = new MemoryObjectStore();
        const hash = writeWorkbook(store, workbook);
        const roundTripped = readWorkbook(store, hash);

        const otherStore = new MemoryObjectStore();
        const hash2 = writeWorkbook(otherStore, roundTripped);
        expect(hash2).toBe(hash);
        // Reading again from the second store yields the same data.
        expect(readWorkbook(otherStore, hash2)).toEqual(roundTripped);
      }),
      { numRuns: 300 },
    );
  });

  it('P2: equal logical states always produce equal hashes (canonical form)', () => {
    fc.assert(
      fc.property(workbookArb, (workbook) => {
        const a = writeWorkbook(new MemoryObjectStore(), workbook);
        const b = writeWorkbook(new MemoryObjectStore(), reverseKeys(workbook));
        expect(b).toBe(a);
      }),
      { numRuns: 300 },
    );
  });

  it('P2: -0 and 0 hash the same, different values hash differently', () => {
    const newId = createSequentialIdGenerator('A');
    const sheet = createSheetData('S', 1, 1, newId);
    const key = cellKey(sheet.rows[0]!, sheet.cols[0]!);
    const hashOf = (value: number) => {
      const wb: WorkbookData = {
        ...emptyWorkbook(),
        sheets: [{ ...sheet, cells: { [key]: { value } } }],
      };
      return writeWorkbook(new MemoryObjectStore(), wb);
    };
    expect(hashOf(-0)).toBe(hashOf(0));
    expect(hashOf(1)).not.toBe(hashOf(2));
  });

  it('a one-cell edit writes exactly five new objects: cell, row, bucket, sheet, snapshot', () => {
    const newId = createSequentialIdGenerator('B');
    const sheet = createSheetData('Budget', 20, 5, newId);
    sheet.rows.forEach((r, i) => {
      for (const c of sheet.cols) sheet.cells[cellKey(r, c)] = { value: i };
    });
    const store = new MemoryObjectStore();
    const before = writeWorkbook(store, { ...emptyWorkbook(), sheets: [sheet] });
    const sizeBefore = store.size;

    const after = setCell(store, before, sheet.id, sheet.rows[3]!, sheet.cols[2]!, {
      value: 'edited',
    });

    expect(after).not.toBe(before);
    expect(store.size - sizeBefore).toBe(5);
    // Everything that was not edited is unchanged.
    expect(getCell(store, after, sheet.id, sheet.rows[4]!, sheet.cols[2]!)).toEqual(
      getCell(store, before, sheet.id, sheet.rows[4]!, sheet.cols[2]!),
    );
  });

  it('setting a cell back to its old value returns the original snapshot hash', () => {
    const newId = createSequentialIdGenerator('C');
    const sheet = createSheetData('S', 2, 2, newId);
    const store = new MemoryObjectStore();
    const base = writeWorkbook(store, { ...emptyWorkbook(), sheets: [sheet] });
    const [r, c] = [sheet.rows[0]!, sheet.cols[0]!];
    const edited = setCell(store, base, sheet.id, r, c, { value: 5 });
    const cleared = setCell(store, edited, sheet.id, r, c, null);
    expect(cleared).toBe(base);
  });

  it('empty cells are treated as no cell', () => {
    const newId = createSequentialIdGenerator('D');
    const sheet = createSheetData('S', 1, 1, newId);
    const store = new MemoryObjectStore();
    const base = writeWorkbook(store, { ...emptyWorkbook(), sheets: [sheet] });
    const same = setCell(store, base, sheet.id, sheet.rows[0]!, sheet.cols[0]!, { value: null });
    expect(same).toBe(base);
  });

  it('rejects edits to unknown rows or columns and duplicate IDs', () => {
    const newId = createSequentialIdGenerator('E');
    const sheet = createSheetData('S', 2, 2, newId);
    const store = new MemoryObjectStore();
    const base = writeWorkbook(store, { ...emptyWorkbook(), sheets: [sheet] });
    expect(() => setCell(store, base, sheet.id, 'NOPE', sheet.cols[0]!, { value: 1 })).toThrow(
      /Unknown row/,
    );
    expect(() => insertRows(store, base, sheet.id, 0, [sheet.rows[0]!])).toThrow(/already present/);
    expect(() =>
      writeWorkbook(store, {
        ...emptyWorkbook(),
        sheets: [{ ...sheet, rows: [sheet.rows[0]!, sheet.rows[0]!] }],
      }),
    ).toThrow(/Duplicate row/);
  });

  it('structural edits keep untouched cells attached to their row and column IDs', () => {
    const newId = createSequentialIdGenerator('F');
    const sheet = createSheetData('S', 4, 3, newId);
    const [r0, r1, r2, r3] = sheet.rows as [string, string, string, string];
    const [c0, c1] = sheet.cols as [string, string, string];
    sheet.cells[cellKey(r2, c1)] = { value: 'keep me' };
    sheet.cells[cellKey(r1, c0)] = { value: 'gone' };
    const store = new MemoryObjectStore();
    let snap = writeWorkbook(store, { ...emptyWorkbook(), sheets: [sheet] });

    snap = insertRows(store, snap, sheet.id, 0, [newId(), newId()]);
    snap = deleteRows(store, snap, sheet.id, [r1]);
    snap = moveRows(store, snap, sheet.id, [r3, r0], 1);

    expect(getCell(store, snap, sheet.id, r2, c1)).toEqual({ value: 'keep me' });
    const result = getSheet(store, snap, sheet.id);
    expect(result.rows).not.toContain(r1);
    expect(sheetCellKeys(store, result)).toEqual([cellKey(r2, c1)]);

    snap = deleteCols(store, snap, sheet.id, [c1]);
    expect(sheetCellKeys(store, getSheet(store, snap, sheet.id))).toEqual([]);
  });

  it('adds and renames sheets without touching other sheets', () => {
    const newId = createSequentialIdGenerator('G');
    const s1 = createSheetData('One', 2, 2, newId);
    const s2 = createSheetData('Two', 2, 2, newId);
    const store = new MemoryObjectStore();
    const base = writeWorkbook(store, { ...emptyWorkbook(), sheets: [s1] });
    const withTwo = addSheet(store, base, s2);
    const renamed = renameSheet(store, withTwo, s2.id, 'Second');
    const wb = readWorkbook(store, renamed);
    expect(wb.sheets.map((s) => s.name)).toEqual(['One', 'Second']);
    expect(getSheet(store, renamed, s1.id)).toEqual(getSheet(store, base, s1.id));
  });
});
