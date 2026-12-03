import type { ColId, RowId, SheetId } from '../types';

/**
 * Formula token tree.
 *
 * References point at row and column IDs, never at A1 addresses, so a formula keeps pointing at
 * the same logical cell however rows and columns are inserted, deleted or moved.
 * Every node is plain JSON so it can be stored inside a cell object.
 */

export interface CellRef {
  row: RowId;
  col: ColId;
  /** `$` markers are display and fill-down hints; they do not change what the reference points at. */
  absRow?: true;
  absCol?: true;
}

export type BinaryOp = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=';

export type FormulaNode =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'err'; v: string }
  | { t: 'empty' }
  | { t: 'ref'; sheet?: SheetId; row: RowId; col: ColId; absRow?: true; absCol?: true }
  | { t: 'range'; sheet?: SheetId; from: CellRef; to: CellRef }
  /** Whole columns, as in `A:C`. */
  | { t: 'cols'; sheet?: SheetId; from: ColId; to: ColId; absFrom?: true; absTo?: true }
  /** Whole rows, as in `2:5`. */
  | { t: 'rows'; sheet?: SheetId; from: RowId; to: RowId; absFrom?: true; absTo?: true }
  | { t: 'name'; v: string }
  | { t: 'unary'; op: '-' | '+'; arg: FormulaNode }
  | { t: 'pct'; arg: FormulaNode }
  | { t: 'bin'; op: BinaryOp; left: FormulaNode; right: FormulaNode }
  | { t: 'call'; name: string; args: FormulaNode[] };

export const ERROR_LITERALS = [
  '#REF!',
  '#DIV/0!',
  '#N/A',
  '#VALUE!',
  '#NAME?',
  '#NUM!',
  '#NULL!',
] as const;

/** The layout of one sheet, which is all that is needed to translate between IDs and addresses. */
export interface SheetLayout {
  id: SheetId;
  name: string;
  rows: readonly RowId[];
  cols: readonly ColId[];
}

export interface IndexedSheet extends SheetLayout {
  rowIndex: Map<RowId, number>;
  colIndex: Map<ColId, number>;
}

/** Everything the parser and renderer need to know about the workbook layout. */
export interface FormulaContext {
  /** The sheet that contains the formula. Unqualified references point here. */
  currentSheetId: SheetId;
  sheetById(id: SheetId): IndexedSheet | undefined;
  /** Case-insensitive lookup, like spreadsheet sheet names. */
  sheetByName(name: string): IndexedSheet | undefined;
}

export function createFormulaContext(
  sheets: SheetLayout[],
  currentSheetId: SheetId,
): FormulaContext {
  const byId = new Map<SheetId, IndexedSheet>();
  const byName = new Map<string, IndexedSheet>();
  for (const sheet of sheets) {
    const indexed: IndexedSheet = {
      id: sheet.id,
      name: sheet.name,
      rows: sheet.rows,
      cols: sheet.cols,
      rowIndex: new Map(sheet.rows.map((id, i) => [id, i])),
      colIndex: new Map(sheet.cols.map((id, i) => [id, i])),
    };
    byId.set(sheet.id, indexed);
    byName.set(sheet.name.toLowerCase(), indexed);
  }
  return {
    currentSheetId,
    sheetById: (id) => byId.get(id),
    sheetByName: (name) => byName.get(name.toLowerCase()),
  };
}
