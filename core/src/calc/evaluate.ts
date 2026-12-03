import { DetailedCellError, HyperFormula, type RawCellContent } from 'hyperformula';
import { formulaFromJson } from '../formula/refs';
import { unsupportedFunctions } from '../formula/functions';
import { renderFormula } from '../formula/render';
import { createFormulaContext, type FormulaNode, type SheetLayout } from '../formula/types';
import { loadSheet, type Sheet } from '../sheets';
import { getTyped, type ObjectStore } from '../store';
import type { ColId, Hash, RowId, SheetId } from '../types';
import { cellEntries } from '../cells';
import { getSnapshot } from '../workbook';
import { isValidName, parseNamedRange } from './named';

export interface CalcError {
  error: string;
}
export type CalcValue = number | string | boolean | null | CalcError;

export function isCalcError(value: CalcValue): value is CalcError {
  return typeof value === 'object' && value !== null;
}

/** Functions whose result changes from one evaluation to the next. */
export const VOLATILE_FUNCTIONS: ReadonlySet<string> = new Set([
  'NOW',
  'TODAY',
  'RAND',
  'RANDBETWEEN',
]);

export interface Evaluation {
  snapshot: Hash;
  /** Sheet layouts in workbook order. Names are internal aliases, not the sheets' display names. */
  layouts: SheetLayout[];
  /** Computed value of every grid position, indexed `[rowIndex][colIndex]`. */
  values: Map<SheetId, CalcValue[][]>;
  /** Value of one cell. Unknown sheets, rows and columns give `null`. */
  getValue(sheet: SheetId, row: RowId, col: ColId): CalcValue;
  /** Problems found while preparing the sheets (invalid formulas, bad names). */
  warnings: string[];
  /** Functions used by formulas that the calculation engine does not provide. */
  unsupportedFunctions: string[];
}

/**
 * Text cells go to the engine with a leading apostrophe, which it reads as "this is text" and
 * strips. Without it, text such as "123", "TRUE", "1/2/2020" or "=A1" would be converted.
 */
function textContent(text: string): RawCellContent {
  return `'${text}`;
}

/**
 * Engine settings. Smart rounding is off: it rounds results to 14 digits and turns very small
 * numbers into blanks, while we want exactly the value that was stored or calculated.
 */
const ENGINE_CONFIG = { licenseKey: 'gpl-v3', smartRounding: false } as const;

function toCalcValue(raw: unknown): CalcValue {
  if (raw instanceof DetailedCellError) return { error: raw.value };
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : { error: '#NUM!' };
  if (typeof raw === 'string' || typeof raw === 'boolean') return raw;
  return { error: '#VALUE!' };
}

/**
 * Computes every cell of a snapshot with HyperFormula.
 *
 * Formulas are rendered from their ID-based form to A1 text for the current layout. Sheets get
 * internal names (`sheet_0`, `sheet_1`, ...) so duplicate or unusual display names cannot break
 * the engine.
 */
export function evaluateSnapshot(store: ObjectStore, snapshotHash: Hash): Evaluation {
  const snapshot = getSnapshot(store, snapshotHash);
  const sheets: Sheet[] = snapshot.sheetOrder.map((id) => loadSheet(store, snapshot.sheets[id]!));
  const layouts: SheetLayout[] = sheets.map((sheet, i) => ({
    id: sheet.id,
    name: `sheet_${i}`,
    rows: sheet.rows,
    cols: sheet.cols,
  }));
  const warnings: string[] = [];
  const unsupported = new Set<string>();

  const input: Record<string, RawCellContent[][]> = {};
  sheets.forEach((sheet, i) => {
    const ctx = createFormulaContext(layouts, sheet.id);
    const rowIndex = new Map(sheet.rows.map((id, r) => [id, r]));
    const colIndex = new Map(sheet.cols.map((id, c) => [id, c]));
    const grid: RawCellContent[][] = sheet.rows.map(() =>
      new Array<RawCellContent>(sheet.cols.length).fill(null),
    );

    for (const { rowId, colId, hash } of cellEntries(store, sheet.buckets)) {
      const key = `${rowId}:${colId}`;
      const r = rowIndex.get(rowId);
      const c = colIndex.get(colId);
      if (r === undefined || c === undefined) continue;
      const cell = getTyped(store, hash, 'cell');

      if (cell.formula !== undefined) {
        let ast: FormulaNode | null = null;
        try {
          ast = formulaFromJson(cell.formula);
        } catch (error) {
          warnings.push(`Sheet "${sheet.name}" cell ${key}: ${(error as Error).message}`);
        }
        if (ast) {
          for (const name of unsupportedFunctions(ast)) unsupported.add(name);
          grid[r]![c] = renderFormula(ast, ctx, { quotesAsChar: true });
        } else {
          grid[r]![c] = '=#VALUE!';
        }
      } else if (typeof cell.value === 'string') {
        grid[r]![c] = textContent(cell.value);
      } else {
        grid[r]![c] = cell.value;
      }
    }
    input[layouts[i]!.name] = grid;
  });

  // Named ranges become engine "named expressions".
  const namedExpressions: Array<{ name: string; expression: string }> = [];
  const wholeCtx = layouts[0] ? createFormulaContext(layouts, layouts[0].id) : null;
  for (const [name, json] of Object.entries(snapshot.namedRanges)) {
    const def = parseNamedRange(json);
    if (!isValidName(name) || !def) {
      warnings.push(`Named range "${name}" is not valid and was ignored`);
      continue;
    }
    if (def.kind === 'value') {
      const v = def.value;
      const expression =
        typeof v === 'string'
          ? renderFormula({ t: 'str', v }, createFormulaContext([], ''), { quotesAsChar: true })
          : `=${v === null ? '""' : String(v)}`;
      namedExpressions.push({ name, expression });
    } else if (wholeCtx) {
      const text = renderFormula(
        {
          t: 'range',
          sheet: def.sheet,
          from: { ...def.from, absRow: true, absCol: true },
          to: { ...def.to, absRow: true, absCol: true },
        },
        wholeCtx,
      );
      if (text.includes('#REF!'))
        warnings.push(`Named range "${name}" points at a deleted row, column or sheet`);
      else namedExpressions.push({ name, expression: text });
    }
  }

  let engine: HyperFormula;
  try {
    engine = HyperFormula.buildFromSheets(input, ENGINE_CONFIG, namedExpressions);
  } catch (error) {
    warnings.push(`Named ranges were ignored: ${(error as Error).message}`);
    engine = HyperFormula.buildFromSheets(input, ENGINE_CONFIG, []);
  }

  const values = new Map<SheetId, CalcValue[][]>();
  layouts.forEach((layout, i) => {
    const raw = engine.getSheetValues(i);
    const grid: CalcValue[][] = layout.rows.map((_, r) =>
      layout.cols.map((__, c) => toCalcValue(raw[r]?.[c])),
    );
    values.set(layout.id, grid);
  });
  engine.destroy();

  const indexes = new Map(
    layouts.map((l) => [
      l.id,
      {
        rows: new Map(l.rows.map((id, i) => [id, i])),
        cols: new Map(l.cols.map((id, i) => [id, i])),
      },
    ]),
  );

  return {
    snapshot: snapshotHash,
    layouts,
    values,
    warnings,
    unsupportedFunctions: [...unsupported].sort(),
    getValue(sheet, row, col) {
      const index = indexes.get(sheet);
      const r = index?.rows.get(row);
      const c = index?.cols.get(col);
      if (r === undefined || c === undefined) return null;
      return values.get(sheet)?.[r]?.[c] ?? null;
    },
  };
}
