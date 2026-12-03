import { formulaFromJson, findDanglingTargets, walkFormula } from '../formula/refs';
import {
  createFormulaContext,
  type FormulaContext,
  type FormulaNode,
  type SheetLayout,
} from '../formula/types';
import type { WorkbookDiff } from '../diff/types';
import type { SemanticDiff } from '../calc/semantic';
import { isCalcError } from '../calc/evaluate';
import type { CellData, ColId, RowId, SheetId } from '../types';

export type RiskRule =
  /** A formula was replaced by a typed-in number or text. */
  | 'formula-overwritten'
  /** An edited formula covers fewer cells than before (for example SUM(A1:A12) became SUM(A1:A11)). */
  | 'range-shrunk'
  /** An edited formula now points at a row, column or sheet that no longer exists. */
  | 'formula-broken'
  /** A cell now shows an error it did not show before. */
  | 'new-error'
  /** A circular reference: a formula that depends on itself. */
  | 'circular-reference'
  /** A calculated number changed sign (for example cash went from positive to negative). */
  | 'sign-flip'
  /** A calculated number moved a lot. */
  | 'large-change';

export interface RiskFlag {
  /** Stable: rule plus cell. */
  id: string;
  rule: RiskRule;
  severity: 'warning' | 'info';
  sheetId: SheetId;
  rowId: RowId;
  colId: ColId;
  message: string;
}

export interface RiskOptions {
  /** A downstream change of at least this fraction counts as large. Default 0.5 (50%). */
  largeChange?: number;
  /** Most flags returned. Default 200. */
  limit?: number;
  /**
   * Whether a cell is a final result (nothing else uses it). When given, "large change" notes are
   * only raised for final results, so one edit does not produce a note for every step in between.
   */
  isOutput?: (sheetId: SheetId, rowId: RowId, colId: ColId) => boolean;
}

export interface RiskInput {
  diff: WorkbookDiff;
  semantic: SemanticDiff;
  /** Sheet layouts before and after, to measure ranges and resolve references. */
  before: SheetLayout[];
  after: SheetLayout[];
}

const SEVERITY_ORDER = { warning: 0, info: 1 } as const;
const RULE_ORDER: RiskRule[] = [
  'circular-reference',
  'formula-broken',
  'new-error',
  'formula-overwritten',
  'range-shrunk',
  'sign-flip',
  'large-change',
];

function readFormula(cell: CellData | null): FormulaNode | null {
  if (!cell || cell.formula === undefined) return null;
  try {
    return formulaFromJson(cell.formula);
  } catch {
    return null;
  }
}

/** Number of cells each range in a formula covers, in order of appearance. */
function rangeSizes(ast: FormulaNode, ctx: FormulaContext): number[] {
  const sizes: number[] = [];
  walkFormula(ast, (node) => {
    if (node.t !== 'range' && node.t !== 'cols' && node.t !== 'rows') return;
    const sheet = ctx.sheetById(node.sheet ?? ctx.currentSheetId);
    if (!sheet) return sizes.push(0);
    if (node.t === 'range') {
      const r0 = sheet.rowIndex.get(node.from.row);
      const r1 = sheet.rowIndex.get(node.to.row);
      const c0 = sheet.colIndex.get(node.from.col);
      const c1 = sheet.colIndex.get(node.to.col);
      if (r0 === undefined || r1 === undefined || c0 === undefined || c1 === undefined)
        return sizes.push(0);
      return sizes.push((Math.abs(r1 - r0) + 1) * (Math.abs(c1 - c0) + 1));
    }
    const index = node.t === 'cols' ? sheet.colIndex : sheet.rowIndex;
    const a = index.get(node.from);
    const b = index.get(node.to);
    if (a === undefined || b === undefined) return sizes.push(0);
    const lines = Math.abs(b - a) + 1;
    return sizes.push(lines * (node.t === 'cols' ? sheet.rows.length : sheet.cols.length));
  });
  return sizes;
}

const pct = (fraction: number) => `${Math.round(Math.abs(fraction) * 100)}%`;
const fmt = (n: number) =>
  Number.isInteger(n)
    ? n.toLocaleString('en-US')
    : n.toLocaleString('en-US', { maximumSignificantDigits: 6 });

/**
 * Rule-based checks over a change: things a reviewer should look at before trusting the result.
 * Pure and deterministic; the same input always gives the same flags in the same order.
 */
export function detectRisks(input: RiskInput, options: RiskOptions = {}): RiskFlag[] {
  const largeChange = options.largeChange ?? 0.5;
  const limit = options.limit ?? 200;
  const flags = new Map<string, RiskFlag>();
  const add = (flag: Omit<RiskFlag, 'id'>) => {
    const id = `${flag.rule}:${flag.sheetId}:${flag.rowId}:${flag.colId}`;
    if (!flags.has(id)) flags.set(id, { id, ...flag });
  };

  /* Edits to the cells themselves */
  for (const sheet of input.diff.sheets) {
    if (sheet.kind !== 'modified') continue;
    const ctxBefore = createFormulaContext(input.before, sheet.sheetId);
    const ctxAfter = createFormulaContext(input.after, sheet.sheetId);
    for (const cell of sheet.cells) {
      if (cell.structural) continue;
      const where = { sheetId: sheet.sheetId, rowId: cell.rowId, colId: cell.colId };
      if (cell.fields.formula === 'removed' && cell.after !== null && cell.after.value !== null) {
        add({
          ...where,
          rule: 'formula-overwritten',
          severity: 'warning',
          message:
            'A formula was replaced by a typed-in value, so this cell no longer updates when its inputs change.',
        });
      }
      const was = readFormula(cell.before);
      const now = readFormula(cell.after);
      if (now && (cell.fields.formula === 'edited' || cell.fields.formula === 'added')) {
        const brokenNow = findDanglingTargets(now, ctxAfter).length;
        const brokenBefore = was ? findDanglingTargets(was, ctxBefore).length : 0;
        if (brokenNow > brokenBefore) {
          add({
            ...where,
            rule: 'formula-broken',
            severity: 'warning',
            message: 'This formula points at a row, column or sheet that no longer exists (#REF!).',
          });
        }
      }
      if (was && now && cell.fields.formula === 'edited') {
        const a = rangeSizes(was, ctxBefore);
        const b = rangeSizes(now, ctxAfter);
        if (a.length === b.length && a.length > 0) {
          const before = a.reduce((x, y) => x + y, 0);
          const after = b.reduce((x, y) => x + y, 0);
          if (after < before && after > 0) {
            add({
              ...where,
              rule: 'range-shrunk',
              severity: 'warning',
              message: `The range in this formula now covers ${fmt(after)} cell${after === 1 ? '' : 's'} instead of ${fmt(before)}. Check that no rows were left out.`,
            });
          }
        }
      }
    }
  }

  /* What the change did to calculated values */
  for (const change of input.semantic.changes) {
    const where = { sheetId: change.sheetId, rowId: change.rowId, colId: change.colId };
    if (change.kind === 'became-error' || change.kind === 'error-changed') {
      const error = isCalcError(change.after) ? change.after.error : '#VALUE!';
      if (error === '#CYCLE!') {
        add({
          ...where,
          rule: 'circular-reference',
          severity: 'warning',
          message: 'This formula now depends on itself (circular reference).',
        });
      } else if (change.kind === 'became-error') {
        add({
          ...where,
          rule: 'new-error',
          severity: 'warning',
          message: `This cell now shows ${error}.`,
        });
      }
      continue;
    }
    if (change.kind !== 'numeric' || change.edited) continue;
    const before = change.before as number;
    const after = change.after as number;
    if (before !== 0 && after !== 0 && Math.sign(before) !== Math.sign(after)) {
      add({
        ...where,
        rule: 'sign-flip',
        // Turning negative is a risk; turning positive is worth knowing but not a warning.
        severity: after < 0 ? 'warning' : 'info',
        message: `Went from ${fmt(before)} to ${fmt(after)}: it changed from ${before > 0 ? 'positive to negative' : 'negative to positive'}.`,
      });
    } else if (
      change.percent !== null &&
      Math.abs(change.percent) >= largeChange &&
      (options.isOutput === undefined ||
        options.isOutput(change.sheetId, change.rowId, change.colId))
    ) {
      add({
        ...where,
        rule: 'large-change',
        severity: 'info',
        message: `${change.percent > 0 ? 'Up' : 'Down'} ${pct(change.percent)}, from ${fmt(before)} to ${fmt(after)}.`,
      });
    }
  }

  return [...flags.values()]
    .sort(
      (x, y) =>
        SEVERITY_ORDER[x.severity] - SEVERITY_ORDER[y.severity] ||
        RULE_ORDER.indexOf(x.rule) - RULE_ORDER.indexOf(y.rule) ||
        (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
    )
    .slice(0, limit);
}
