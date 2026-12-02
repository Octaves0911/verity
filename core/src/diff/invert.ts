import { diffAxis } from './axis';
import { classifyCellChange } from './diff';
import type { CellChange, KeyedChange, SheetDiff, WorkbookDiff } from './types';

function invertCell(change: CellChange): CellChange {
  return {
    rowId: change.rowId,
    colId: change.colId,
    kind: change.kind === 'added' ? 'removed' : change.kind === 'removed' ? 'added' : 'changed',
    before: change.after,
    after: change.before,
    structural: change.structural,
    fields: classifyCellChange(change.after, change.before),
  };
}

function invertKeyed(changes: KeyedChange[]): KeyedChange[] {
  return changes.map((c) => ({
    key: c.key,
    kind: c.kind === 'added' ? 'removed' : c.kind === 'removed' ? 'added' : 'changed',
    before: c.after,
    after: c.before,
  }));
}

function invertSheet(change: SheetDiff): SheetDiff {
  switch (change.kind) {
    case 'added':
      return { kind: 'removed', sheetId: change.sheetId, sheet: change.sheet };
    case 'removed':
      return { kind: 'added', sheetId: change.sheetId, sheet: change.sheet };
    case 'modified':
      return {
        kind: 'modified',
        sheetId: change.sheetId,
        name: change.name && { before: change.name.after, after: change.name.before },
        rows: change.rows && diffAxis(change.rows.after, change.rows.before),
        cols: change.cols && diffAxis(change.cols.after, change.cols.before),
        cells: change.cells.map(invertCell),
      };
  }
}

/**
 * The diff that undoes `diff`. For any snapshots a and b, `invertDiff(diff(a, b))` equals
 * `diff(b, a)`.
 */
export function invertDiff(diff: WorkbookDiff): WorkbookDiff {
  return {
    sheetOrder: diff.sheetOrder && { before: diff.sheetOrder.after, after: diff.sheetOrder.before },
    sheets: diff.sheets.map(invertSheet),
    namedRanges: invertKeyed(diff.namedRanges),
    settings: invertKeyed(diff.settings),
  };
}
