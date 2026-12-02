import type { Json } from '../canonical';
import type { CellData, ColId, RowId, SheetData, SheetId } from '../types';

/**
 * Change to the order of a row or column list. Only present when the list changed.
 * `inserted`, `deleted` and `moved` are derived from `before` and `after`:
 *  - inserted: IDs only in `after`, in `after` order
 *  - deleted: IDs only in `before`, in `before` order
 *  - moved: IDs in both that are not part of the longest unchanged run, in `after` order
 */
export interface AxisChange {
  before: string[];
  after: string[];
  inserted: string[];
  deleted: string[];
  moved: string[];
}

export type FormulaChange = 'none' | 'added' | 'removed' | 'edited';

export interface CellChangeFields {
  value: boolean;
  /**
   * `removed` means a formula was replaced by a typed-in value. `added` is the reverse.
   * Both are worth flagging in review.
   */
  formula: FormulaChange;
  format: boolean;
  note: boolean;
}

export interface CellChange {
  rowId: RowId;
  colId: ColId;
  kind: 'added' | 'removed' | 'changed';
  before: CellData | null;
  after: CellData | null;
  /**
   * True when the cell appears or disappears because its row or column was inserted or deleted.
   * The cell did not change on its own; views should fold these under the structure change.
   */
  structural: boolean;
  fields: CellChangeFields;
}

export interface SheetModification {
  kind: 'modified';
  sheetId: SheetId;
  name: { before: string; after: string } | null;
  rows: AxisChange | null;
  cols: AxisChange | null;
  /** Sorted by row ID, then column ID. */
  cells: CellChange[];
}

export type SheetDiff =
  | { kind: 'added'; sheetId: SheetId; sheet: SheetData }
  | { kind: 'removed'; sheetId: SheetId; sheet: SheetData }
  | SheetModification;

/**
 * Change to a named range or a workbook setting. `kind` says whether the key exists on each side,
 * because JSON `null` is a legitimate stored value and cannot stand for "absent".
 * For `added`, `before` is meaningless (always `null`); for `removed`, `after` is.
 */
export interface KeyedChange {
  key: string;
  kind: 'added' | 'removed' | 'changed';
  before: Json | null;
  after: Json | null;
}

export interface WorkbookDiff {
  /** Whole sheet list, present when sheets were added, removed or reordered. */
  sheetOrder: { before: SheetId[]; after: SheetId[] } | null;
  /** Sorted by sheet ID. */
  sheets: SheetDiff[];
  /** Sorted by name. */
  namedRanges: KeyedChange[];
  settings: KeyedChange[];
}

export class DiffApplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DiffApplyError';
  }
}
