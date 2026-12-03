import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  collectTargets,
  createFormulaContext,
  createSequentialIdGenerator,
  deleteCols,
  deleteRows,
  emptyWorkbook,
  getSheet,
  insertCols,
  insertRows,
  MemoryObjectStore,
  moveCols,
  moveRows,
  parseFormula,
  renderFormula,
  writeWorkbook,
  ERROR_LITERALS,
  type CellRef,
  type FormulaNode,
  type SheetData,
} from '../src/index';
import { budget, contextFor, mySheet, sheets } from './formula-fixture';

/* Random formula trees over the fixture layout. Indexes stay inside the smallest sheet. */

const MAX_ROW = Math.min(...sheets.map((s) => s.rows.length)) - 1;
const MAX_COL = Math.min(...sheets.map((s) => s.cols.length)) - 1;

const cellRefArb = (sheet: SheetData): fc.Arbitrary<CellRef> =>
  fc
    .record({
      row: fc.integer({ min: 0, max: MAX_ROW }),
      col: fc.integer({ min: 0, max: MAX_COL }),
      absRow: fc.boolean(),
      absCol: fc.boolean(),
    })
    .map(({ row, col, absRow, absCol }) => {
      const ref: CellRef = { row: sheet.rows[row]!, col: sheet.cols[col]! };
      if (absRow) ref.absRow = true;
      if (absCol) ref.absCol = true;
      return ref;
    });

const sheetChoiceArb = fc.constantFrom<SheetData | undefined>(undefined, ...sheets);

const refNodeArb: fc.Arbitrary<FormulaNode> = sheetChoiceArb.chain((sheet) =>
  cellRefArb(sheet ?? budget).map((ref) =>
    sheet ? { t: 'ref' as const, sheet: sheet.id, ...ref } : { t: 'ref' as const, ...ref },
  ),
);

const rangeNodeArb: fc.Arbitrary<FormulaNode> = sheetChoiceArb.chain((sheet) =>
  fc.tuple(cellRefArb(sheet ?? budget), cellRefArb(sheet ?? budget)).map(([from, to]) =>
    sheet
      ? { t: 'range' as const, sheet: sheet.id, from, to }
      : { t: 'range' as const, from, to },
  ),
);

const lineNodeArb: fc.Arbitrary<FormulaNode> = fc
  .record({
    sheet: sheetChoiceArb,
    kind: fc.constantFrom('cols' as const, 'rows' as const),
    a: fc.nat(MAX_ROW),
    b: fc.nat(MAX_ROW),
    absFrom: fc.boolean(),
    absTo: fc.boolean(),
  })
  .map(({ sheet, kind, a, b, absFrom, absTo }) => {
    const layout = sheet ?? budget;
    const ids = kind === 'cols' ? layout.cols : layout.rows;
    const node: Extract<FormulaNode, { t: 'cols' | 'rows' }> = {
      t: kind,
      from: ids[a % (kind === 'cols' ? MAX_COL + 1 : MAX_ROW + 1)]!,
      to: ids[b % (kind === 'cols' ? MAX_COL + 1 : MAX_ROW + 1)]!,
    };
    if (sheet) node.sheet = sheet.id;
    if (absFrom) node.absFrom = true;
    if (absTo) node.absTo = true;
    return node;
  });

const leafArb: fc.Arbitrary<FormulaNode> = fc.oneof(
  fc
    .double({ min: 0, max: 1e30, noNaN: true, noDefaultInfinity: true })
    .map((v) => ({ t: 'num' as const, v: Math.abs(v) })),
  fc.string({ maxLength: 6 }).map((v) => ({ t: 'str' as const, v })),
  fc.boolean().map((v) => ({ t: 'bool' as const, v })),
  fc.constantFrom(...ERROR_LITERALS).map((v) => ({ t: 'err' as const, v })),
  fc.constantFrom('rate', 'nm_tax', 'x.y').map((v) => ({ t: 'name' as const, v })),
  refNodeArb,
  rangeNodeArb,
  lineNodeArb,
);

const BINARY_OPS = ['+', '-', '*', '/', '^', '&', '=', '<>', '<', '>', '<=', '>='] as const;

const formulaArb: fc.Arbitrary<FormulaNode> = fc.letrec<{ node: FormulaNode }>((tie) => ({
  node: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    leafArb,
    fc.record({
      t: fc.constant('unary' as const),
      op: fc.constantFrom('-' as const, '+' as const),
      arg: tie('node'),
    }),
    fc.record({ t: fc.constant('pct' as const), arg: tie('node') }),
    fc.record({
      t: fc.constant('bin' as const),
      op: fc.constantFrom(...BINARY_OPS),
      left: tie('node'),
      right: tie('node'),
    }),
    fc.record({
      t: fc.constant('call' as const),
      name: fc.constantFrom('SUM', 'IF', 'ROUND', 'STDEV.S', 'LOG10'),
      args: fc.array(tie('node'), { maxLength: 3 }),
    }),
  ),
})).node;

describe('formula property tests', () => {
  it('rendering then parsing returns the identical tree', () => {
    const ctx = contextFor();
    fc.assert(
      fc.property(formulaArb, (ast) => {
        const text = renderFormula(ast, ctx);
        const result = parseFormula(text, ctx);
        expect(result.ok, text).toBe(true);
        if (result.ok) expect(result.ast, text).toEqual(ast);
      }),
      { numRuns: 1000 },
    );
  });

  it('P10: formulas keep pointing at the same logical cells after inserts, deletes and moves', () => {
    const opArb = fc.record({
      kind: fc.constantFrom('insR', 'insC', 'delR', 'delC', 'movR', 'movC'),
      sheet: fc.constantFrom(0, 1, 2),
      a: fc.nat(1000),
      b: fc.nat(1000),
      n: fc.nat(1000),
    });

    fc.assert(
      fc.property(formulaArb, fc.array(opArb, { maxLength: 12 }), (ast, ops) => {
        const originalCtx = contextFor();
        const text = renderFormula(ast, originalCtx);

        // Cells the formula points at must survive the edits (deleting them is a different case).
        const protectedIds = new Set<string>();
        for (const target of collectTargets(ast, originalCtx)) {
          if (target.row !== null) protectedIds.add(`${target.sheet}|${target.row}`);
          if (target.col !== null) protectedIds.add(`${target.sheet}|${target.col}`);
        }

        const store = new MemoryObjectStore();
        const newId = createSequentialIdGenerator('N');
        let snap = writeWorkbook(store, { ...emptyWorkbook(), sheets: structuredClone(sheets) });

        for (const op of ops) {
          const target = sheets[op.sheet]!;
          const current = getSheet(store, snap, target.id);
          const axis = op.kind.endsWith('R') ? current.rows : current.cols;
          const isRow = op.kind.endsWith('R');

          if (op.kind.startsWith('ins')) {
            const ids = Array.from({ length: 1 + (op.n % 3) }, () => newId());
            const index = op.a % (axis.length + 1);
            snap = isRow
              ? insertRows(store, snap, target.id, index, ids)
              : insertCols(store, snap, target.id, index, ids);
          } else if (op.kind.startsWith('del')) {
            const candidates = axis.filter((id) => !protectedIds.has(`${target.id}|${id}`));
            if (candidates.length === 0) continue;
            const id = candidates[op.a % candidates.length]!;
            snap = isRow
              ? deleteRows(store, snap, target.id, [id])
              : deleteCols(store, snap, target.id, [id]);
          } else {
            const count = Math.min(1 + (op.n % 3), axis.length);
            const start = op.a % (axis.length - count + 1);
            const ids = axis.slice(start, start + count);
            const toIndex = op.b % (axis.length - ids.length + 1);
            snap = isRow
              ? moveRows(store, snap, target.id, ids, toIndex)
              : moveCols(store, snap, target.id, ids, toIndex);
          }
        }

        const editedCtx = createFormulaContext(
          sheets.map((s) => {
            const edited = getSheet(store, snap, s.id);
            return { id: s.id, name: s.name, rows: edited.rows, cols: edited.cols };
          }),
          budget.id,
        );

        // The tree is untouched by structure edits; only the rendered addresses change.
        const editedText = renderFormula(ast, editedCtx);

        // Parsing the new text against the new layout must land on exactly the same IDs.
        const reparsed = parseFormula(editedText, editedCtx);
        expect(reparsed.ok, editedText).toBe(true);
        if (reparsed.ok) expect(reparsed.ast, `${text} -> ${editedText}`).toEqual(ast);
      }),
      { numRuns: 400 },
    );
  });

  it('P10 (example): inserting above shifts addresses but not targets', () => {
    const ast = parseFormula('=B4*C2', contextFor());
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    const store = new MemoryObjectStore();
    let snap = writeWorkbook(store, { ...emptyWorkbook(), sheets: structuredClone(sheets) });
    snap = insertRows(store, snap, budget.id, 0, ['AAAAAAAAAAAAAAAAAAAAAAAAAA']);
    const edited = getSheet(store, snap, budget.id);
    const ctx = createFormulaContext(
      [
        { id: budget.id, name: budget.name, rows: edited.rows, cols: edited.cols },
        mySheet,
      ],
      budget.id,
    );
    expect(renderFormula(ast.ast, ctx)).toBe('=B5*C3');
  });
});
