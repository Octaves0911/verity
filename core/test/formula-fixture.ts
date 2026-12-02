import {
  createFormulaContext,
  createSequentialIdGenerator,
  createSheetData,
  type FormulaContext,
  type SheetData,
} from '../src/index';

const newId = createSequentialIdGenerator('F');

/** Deterministic two-sheet layout shared by formula tests. */
export const budget: SheetData = createSheetData('Budget', 30, 10, newId);
export const mySheet: SheetData = createSheetData('My Sheet', 15, 8, newId);
export const q1Sheet: SheetData = createSheetData('Q1', 5, 5, newId);

export const sheets: SheetData[] = [budget, mySheet, q1Sheet];

export function contextFor(layouts: SheetData[] = sheets, current = budget.id): FormulaContext {
  return createFormulaContext(layouts, current);
}

/** Row and column IDs of a cell in the fixture, by 0-based indexes. */
export function idsOf(sheet: SheetData, row: number, col: number) {
  return { row: sheet.rows[row]!, col: sheet.cols[col]! };
}
