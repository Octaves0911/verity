import { canonicalize, type Json } from '../canonical';
import { getTyped, type ObjectStore } from '../store';
import { loadSheet, type Sheet } from '../sheets';
import type { CellData, Hash, SnapshotObject } from '../types';
import { diffBuckets } from '../cells';
import { readSheet, toCellData } from '../workbook';
import { diffAxis } from './axis';
import type {
  CellChange,
  CellChangeFields,
  FormulaChange,
  KeyedChange,
  SheetDiff,
  WorkbookDiff,
} from './types';

const same = (a: unknown, b: unknown) => canonicalize(a) === canonicalize(b);

/** What changed between two versions of one cell. */
export function classifyCellChange(
  before: CellData | null,
  after: CellData | null,
): CellChangeFields {
  const a = before ?? { value: null };
  const b = after ?? { value: null };
  let formula: FormulaChange = 'none';
  if (a.formula === undefined && b.formula !== undefined) formula = 'added';
  else if (a.formula !== undefined && b.formula === undefined) formula = 'removed';
  else if (a.formula !== undefined && b.formula !== undefined && !same(a.formula, b.formula)) {
    formula = 'edited';
  }
  return {
    value: !same(a.value, b.value),
    formula,
    format: a.format !== b.format,
    note: a.note !== b.note,
  };
}

function diffKeyed(before: Record<string, Json>, after: Record<string, Json>): KeyedChange[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const out: KeyedChange[] = [];
  for (const key of keys) {
    const a = before[key];
    const b = after[key];
    if (a !== undefined && b !== undefined && same(a, b)) continue;
    out.push({
      key,
      kind: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed',
      before: a ?? null,
      after: b ?? null,
    });
  }
  return out;
}

function diffSheetObjects(
  store: ObjectStore,
  beforeHash: Hash,
  afterHash: Hash,
  a: Sheet,
  b: Sheet,
): SheetDiff | null {
  if (beforeHash === afterHash) return null;

  const rows = diffAxis(a.rows, b.rows);
  const cols = diffAxis(a.cols, b.cols);
  const name = a.name === b.name ? null : { before: a.name, after: b.name };

  // Rows and columns that exist on only one side explain cells that appear or vanish with them.
  const structuralRows = new Set(rows ? [...rows.inserted, ...rows.deleted] : []);
  const structuralCols = new Set(cols ? [...cols.inserted, ...cols.deleted] : []);

  const cells: CellChange[] = [];
  const readCell = (hash: Hash | undefined): CellData | null =>
    hash === undefined ? null : toCellData(getTyped(store, hash, 'cell'));

  for (const { rowId, colId, before: x, after: y } of diffBuckets(store, a.buckets, b.buckets)) {
    const before = readCell(x);
    const after = readCell(y);
    cells.push({
      rowId,
      colId,
      kind: before === null ? 'added' : after === null ? 'removed' : 'changed',
      before,
      after,
      structural: structuralRows.has(rowId) || structuralCols.has(colId),
      fields: classifyCellChange(before, after),
    });
  }
  cells.sort((p, q) =>
    p.rowId !== q.rowId
      ? p.rowId < q.rowId
        ? -1
        : 1
      : p.colId < q.colId
        ? -1
        : p.colId > q.colId
          ? 1
          : 0,
  );

  if (!rows && !cols && !name && cells.length === 0) return null;
  return { kind: 'modified', sheetId: b.id, name, rows, cols, cells };
}

/**
 * Diff between two snapshots. Cheap when little changed: identical snapshots, sheets and cells
 * are skipped by hash comparison without being read.
 */
export function diffSnapshots(store: ObjectStore, before: Hash, after: Hash): WorkbookDiff {
  const empty: WorkbookDiff = { sheetOrder: null, sheets: [], namedRanges: [], settings: [] };
  if (before === after) return empty;

  const a: SnapshotObject = getTyped(store, before, 'snapshot');
  const b: SnapshotObject = getTyped(store, after, 'snapshot');

  const sheetIds = [...new Set([...a.sheetOrder, ...b.sheetOrder])].sort();
  const sheets: SheetDiff[] = [];
  for (const sheetId of sheetIds) {
    const x = a.sheets[sheetId];
    const y = b.sheets[sheetId];
    if (x !== undefined && y === undefined) {
      sheets.push({ kind: 'removed', sheetId, sheet: readSheet(store, x) });
    } else if (x === undefined && y !== undefined) {
      sheets.push({ kind: 'added', sheetId, sheet: readSheet(store, y) });
    } else if (x !== undefined && y !== undefined) {
      const change = diffSheetObjects(store, x, y, loadSheet(store, x), loadSheet(store, y));
      if (change) sheets.push(change);
    }
  }

  const orderChanged =
    a.sheetOrder.length !== b.sheetOrder.length ||
    a.sheetOrder.some((id, i) => id !== b.sheetOrder[i]);

  return {
    sheetOrder: orderChanged ? { before: [...a.sheetOrder], after: [...b.sheetOrder] } : null,
    sheets,
    namedRanges: diffKeyed(a.namedRanges, b.namedRanges),
    settings: diffKeyed(a.settings, b.settings),
  };
}

export function isEmptyDiff(diff: WorkbookDiff): boolean {
  return (
    diff.sheetOrder === null &&
    diff.sheets.length === 0 &&
    diff.namedRanges.length === 0 &&
    diff.settings.length === 0
  );
}

export interface DiffStats {
  sheetsAdded: number;
  sheetsRemoved: number;
  sheetsRenamed: number;
  rowsInserted: number;
  rowsDeleted: number;
  rowsMoved: number;
  colsInserted: number;
  colsDeleted: number;
  colsMoved: number;
  /** Cells edited on their own, excluding cells that came or went with a row or column. */
  cellsChanged: number;
  /** Cells that came or went with an inserted or deleted row or column. */
  cellsStructural: number;
  /** Formulas replaced by typed-in values. */
  formulasOverwritten: number;
}

export function diffStats(diff: WorkbookDiff): DiffStats {
  const stats: DiffStats = {
    sheetsAdded: 0,
    sheetsRemoved: 0,
    sheetsRenamed: 0,
    rowsInserted: 0,
    rowsDeleted: 0,
    rowsMoved: 0,
    colsInserted: 0,
    colsDeleted: 0,
    colsMoved: 0,
    cellsChanged: 0,
    cellsStructural: 0,
    formulasOverwritten: 0,
  };
  for (const sheet of diff.sheets) {
    if (sheet.kind === 'added') stats.sheetsAdded++;
    else if (sheet.kind === 'removed') stats.sheetsRemoved++;
    else {
      if (sheet.name) stats.sheetsRenamed++;
      if (sheet.rows) {
        stats.rowsInserted += sheet.rows.inserted.length;
        stats.rowsDeleted += sheet.rows.deleted.length;
        stats.rowsMoved += sheet.rows.moved.length;
      }
      if (sheet.cols) {
        stats.colsInserted += sheet.cols.inserted.length;
        stats.colsDeleted += sheet.cols.deleted.length;
        stats.colsMoved += sheet.cols.moved.length;
      }
      for (const cell of sheet.cells) {
        if (cell.structural) stats.cellsStructural++;
        else stats.cellsChanged++;
        if (!cell.structural && cell.fields.formula === 'removed') stats.formulasOverwritten++;
      }
    }
  }
  return stats;
}
