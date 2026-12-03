import * as XLSX from 'xlsx';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cellKey,
  createFormulaContext,
  createSequentialIdGenerator,
  exportXlsx,
  formulaFromJson,
  formulaToJson,
  importXlsx,
  MemoryObjectStore,
  renderFormula,
  writeWorkbook,
  type CellData,
  type FormulaNode,
  type SheetData,
  type WorkbookData,
} from '../src/index';

/** Formulas built only from things Excel and Verity both support. */
function formulaArb(sheets: SheetData[], current: SheetData): fc.Arbitrary<FormulaNode> {
  const rows = Math.min(...sheets.map((s) => s.rows.length));
  const cols = Math.min(...sheets.map((s) => s.cols.length));
  const sheetChoice = fc.constantFrom<SheetData | undefined>(
    undefined,
    ...sheets.filter((s) => s !== current),
  );
  const ref: fc.Arbitrary<FormulaNode> = fc
    .tuple(sheetChoice, fc.nat(rows - 1), fc.nat(cols - 1), fc.boolean(), fc.boolean())
    .map(([sheet, r, c, absRow, absCol]) => {
      const layout = sheet ?? current;
      const node: Extract<FormulaNode, { t: 'ref' }> = {
        t: 'ref',
        row: layout.rows[r]!,
        col: layout.cols[c]!,
      };
      if (sheet) node.sheet = sheet.id;
      if (absRow) node.absRow = true;
      if (absCol) node.absCol = true;
      return node;
    });
  const range: fc.Arbitrary<FormulaNode> = fc
    .tuple(sheetChoice, fc.nat(rows - 1), fc.nat(rows - 1), fc.nat(cols - 1), fc.nat(cols - 1))
    .map(([sheet, r0, r1, c0, c1]) => {
      const layout = sheet ?? current;
      const node: Extract<FormulaNode, { t: 'range' }> = {
        t: 'range',
        from: { row: layout.rows[Math.min(r0, r1)]!, col: layout.cols[Math.min(c0, c1)]! },
        to: { row: layout.rows[Math.max(r0, r1)]!, col: layout.cols[Math.max(c0, c1)]! },
      };
      if (sheet) node.sheet = sheet.id;
      return node;
    });
  const columns: fc.Arbitrary<FormulaNode> = fc
    .tuple(fc.nat(cols - 1), fc.nat(cols - 1))
    .map(([a, b]) => ({
      t: 'cols',
      from: current.cols[Math.min(a, b)]!,
      to: current.cols[Math.max(a, b)]!,
    }));
  const leaf = fc.oneof(
    fc.integer({ min: 0, max: 1000 }).map((v): FormulaNode => ({ t: 'num', v })),
    fc.double({ min: 0, max: 1e6, noNaN: true }).map((v): FormulaNode => ({ t: 'num', v })),
    fc.string({ maxLength: 6 }).map((v): FormulaNode => ({ t: 'str', v })),
    fc.boolean().map((v): FormulaNode => ({ t: 'bool', v })),
    ref,
  );
  return fc.letrec<{ node: FormulaNode }>((tie) => ({
    node: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      leaf,
      fc.record({
        t: fc.constant('bin' as const),
        op: fc.constantFrom('+', '-', '*', '/', '&', '=', '<', '>=') as fc.Arbitrary<'+'>,
        left: tie('node'),
        right: tie('node'),
      }),
      fc.record({
        t: fc.constant('unary' as const),
        op: fc.constant('-' as const),
        arg: tie('node'),
      }),
      fc
        .tuple(fc.constantFrom('SUM', 'AVERAGE', 'MAX', 'COUNT'), range)
        .map(([name, r]): FormulaNode => ({ t: 'call', name, args: [r] })),
      columns.map((r): FormulaNode => ({ t: 'call', name: 'SUM', args: [r] })),
      fc
        .tuple(tie('node'), tie('node'), tie('node'))
        .map(([a, b, c]): FormulaNode => ({ t: 'call', name: 'IF', args: [a, b, c] })),
      fc
        .tuple(tie('node'), fc.integer({ min: 0, max: 3 }))
        .map(([a, d]): FormulaNode => ({
          t: 'call',
          name: 'ROUND',
          args: [a, { t: 'num', v: d }],
        })),
    ),
  })).node;
}

const SHEET_NAMES = ['Inputs', 'Model', 'Q1 Plan', "Bob's", 'Data 2026'];

const workbookArb: fc.Arbitrary<WorkbookData> = fc
  .record({
    sheetCount: fc.integer({ min: 1, max: 3 }),
    rows: fc.integer({ min: 2, max: 8 }),
    cols: fc.integer({ min: 2, max: 5 }),
    seed: fc.nat(),
  })
  .chain(({ sheetCount, rows, cols }) => {
    const newId = createSequentialIdGenerator('P');
    const sheets: SheetData[] = SHEET_NAMES.slice(0, sheetCount).map((name) => ({
      id: newId(),
      name,
      rows: Array.from({ length: rows }, () => newId()),
      cols: Array.from({ length: cols }, () => newId()),
      cells: {},
    }));
    const cellArb = (sheet: SheetData): fc.Arbitrary<CellData> =>
      fc
        .record(
          {
            content: fc.oneof(
              {
                weight: 3,
                arbitrary: fc.integer({ min: -1e6, max: 1e6 }).map((v) => ({ value: v })),
              },
              {
                weight: 2,
                arbitrary: fc
                  .double({ noNaN: true, noDefaultInfinity: true })
                  .filter((n) => !Object.is(n, -0))
                  .map((v) => ({ value: v })),
              },
              { weight: 2, arbitrary: fc.string({ maxLength: 10 }).map((v) => ({ value: v })) },
              { weight: 1, arbitrary: fc.boolean().map((v) => ({ value: v })) },
              {
                weight: 3,
                arbitrary: formulaArb(sheets, sheet).map((f) => ({
                  value: null,
                  formula: formulaToJson(f),
                })),
              },
            ),
            format: fc.constantFrom('0.00', '#,##0', '0%', 'yyyy-mm-dd'),
            note: fc
              .string({ minLength: 1, maxLength: 12 })
              .filter((s) => s.trim() === s && s !== ''),
          },
          { requiredKeys: ['content'] },
        )
        .map(({ content, format, note }) => {
          const cell: CellData = { ...content } as CellData;
          if (format !== undefined) cell.format = format;
          if (note !== undefined) cell.note = note;
          return cell;
        });
    return fc
      .tuple(
        ...sheets.map((sheet) =>
          fc.array(fc.tuple(fc.nat(rows - 1), fc.nat(cols - 1), cellArb(sheet)), { maxLength: 12 }),
        ),
      )
      .map((perSheet) => {
        perSheet.forEach((entries, i) => {
          const sheet = sheets[i]!;
          for (const [r, c, cell] of entries)
            sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[c]!)] = cell;
        });
        return { sheets, namedRanges: {}, settings: {} };
      });
  });

function describeCell(
  workbook: WorkbookData,
  sheetIndex: number,
  cell: CellData | undefined,
): unknown {
  if (!cell) return undefined;
  const sheet = workbook.sheets[sheetIndex]!;
  const out: Record<string, unknown> = { value: cell.value };
  if (cell.formula !== undefined) {
    out.formula = renderFormula(
      formulaFromJson(cell.formula),
      createFormulaContext(workbook.sheets, sheet.id),
    );
  }
  if (cell.format !== undefined) out.format = cell.format;
  if (cell.note !== undefined) out.note = cell.note;
  return out;
}

describe('import/export round trip', () => {
  it('P14: export then import preserves values, formulas, formats and notes', () => {
    fc.assert(
      fc.property(workbookArb, (original) => {
        const store = new MemoryObjectStore();
        const snapshot = writeWorkbook(store, original);
        const { bytes, report } = exportXlsx(store, snapshot);
        expect(report.renamedSheets).toEqual([]);

        const back = importXlsx(bytes, { newId: createSequentialIdGenerator('B') });
        expect(back.workbook.sheets.map((s) => s.name)).toEqual(original.sheets.map((s) => s.name));
        // Values that Verity calculated and wrote are the values Verity calculates again.
        expect(back.report.issueCounts['value-differs'] ?? 0).toBe(0);
        expect(back.report.issues.filter((i) => i.severity === 'warning')).toEqual([]);

        original.sheets.forEach((sheet, i) => {
          const imported = back.workbook.sheets[i]!;
          // Same cells at the same addresses (IDs are new, positions are not).
          const byAddress = (s: SheetData, wb: WorkbookData, index: number) => {
            const out: Record<string, unknown> = {};
            s.rows.forEach((rowId, r) =>
              s.cols.forEach((colId, c) => {
                const cell = s.cells[cellKey(rowId, colId)];
                if (cell) out[XLSX.utils.encode_cell({ r, c })] = describeCell(wb, index, cell);
              }),
            );
            return out;
          };
          expect(byAddress(imported, back.workbook, i)).toEqual(byAddress(sheet, original, i));
        });
      }),
      { numRuns: 150 },
    );
  }, 60_000);
});
