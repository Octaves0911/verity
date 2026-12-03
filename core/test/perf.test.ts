/**
 * Performance budgets from the PRD (§5 success metrics, §15 non-functional requirements):
 * - open (write and hash) a 10,000-cell workbook in under 2 s;
 * - diff and recalculation of a 10,000-cell workbook in under 1 s;
 * - a 100,000-cell workbook stays usable (checked with a looser budget).
 *
 * The model is a worst case for recalculation: every formula depends on one input, so changing it
 * moves every calculated cell. Set VERITY_PERF=1 to also run the 100,000-cell case.
 */
import { describe, expect, it } from 'vitest';
import {
  assessChange,
  cellKey,
  createFormulaContext,
  createSequentialIdGenerator,
  createSheetData,
  formulaToJson,
  MemoryObjectStore,
  parseFormula,
  setCells,
  writeWorkbook,
  type SheetData,
} from '../src/index';

const COLS = 10;

function colLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

/** A sheet of `rows` rows: A is a number, B to I are formulas on the row and the input in J1. */
function model(rows: number): { sheet: SheetData; inputRow: string; inputCol: string } {
  const newId = createSequentialIdGenerator('perf');
  const sheet = createSheetData('Model', rows, COLS, newId);
  const ctx = createFormulaContext([sheet], sheet.id);
  const formula = (text: string) => {
    const parsed = parseFormula(text, ctx);
    if (!parsed.ok) throw new Error(parsed.error);
    return formulaToJson(parsed.ast);
  };
  // Parse each column's formula once per row: the trees differ only in the row reference.
  for (let r = 0; r < rows; r++) {
    const n = r + 1;
    sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[0]!)] = { value: n };
    for (let c = 1; c < COLS - 1; c++) {
      const prev = `${colLetter(c - 1)}${n}`;
      const text = c === 1 ? `=${prev}*$J$1` : `=${prev}+A${n}`;
      sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[c]!)] = {
        value: null,
        formula: formula(text),
      };
    }
  }
  sheet.cells[cellKey(sheet.rows[0]!, sheet.cols[COLS - 1]!)] = { value: 2 };
  return { sheet, inputRow: sheet.rows[0]!, inputCol: sheet.cols[COLS - 1]! };
}

function time<T>(work: () => T): { result: T; ms: number } {
  const start = performance.now();
  const result = work();
  return { result, ms: performance.now() - start };
}

function run(rows: number) {
  const { sheet, inputRow, inputCol } = model(rows);
  const store = new MemoryObjectStore();
  const open = time(() => writeWorkbook(store, { sheets: [sheet], namedRanges: {}, settings: {} }));
  const edit = time(() =>
    setCells(store, open.result, sheet.id, [
      { rowId: inputRow, colId: inputCol, cell: { value: 3 } },
    ]),
  );
  const assess = time(() => assessChange(store, open.result, edit.result));
  return { open: open.ms, edit: edit.ms, assess: assess.ms, assessment: assess.result };
}

describe('performance budgets', () => {
  it('10,000 cells: opens in under 2 s; diff and recalculation in under 1 s', () => {
    run(100); // Warm up the JIT and HyperFormula.
    const r = run(1000);
    console.log(
      `10k cells: open ${r.open.toFixed(0)} ms, edit ${r.edit.toFixed(0)} ms, diff+recalc ${r.assess.toFixed(0)} ms`,
    );
    // Every calculated cell moved: the work was really done.
    expect(r.assessment.semantic.changes.length).toBe(1000 * (COLS - 2) + 1);
    expect(r.open).toBeLessThan(2000);
    expect(r.edit).toBeLessThan(100);
    expect(r.assess).toBeLessThan(1000);
  });

  it.runIf(process.env.VERITY_PERF === '1')(
    '100,000 cells: stays usable (open under 15 s, edit under 0.5 s, diff+recalc under 10 s)',
    () => {
      const r = run(10_000);
      console.log(
        `100k cells: open ${r.open.toFixed(0)} ms, edit ${r.edit.toFixed(0)} ms, diff+recalc ${r.assess.toFixed(0)} ms`,
      );
      expect(r.open).toBeLessThan(15_000);
      expect(r.edit).toBeLessThan(500);
      expect(r.assess).toBeLessThan(10_000);
    },
    120_000,
  );
});
