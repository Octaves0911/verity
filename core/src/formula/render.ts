import { colToLetters, formatAddress } from './address';
import type { BinaryOp, CellRef, FormulaContext, FormulaNode, IndexedSheet } from './types';

const BINARY_PRECEDENCE: Record<BinaryOp, number> = {
  '=': 1,
  '<>': 1,
  '<': 1,
  '>': 1,
  '<=': 1,
  '>=': 1,
  '&': 2,
  '+': 3,
  '-': 3,
  '*': 4,
  '/': 4,
  '^': 5,
};
const PERCENT_PRECEDENCE = 6;
const UNARY_PRECEDENCE = 7;
const ATOM_PRECEDENCE = 9;

function precedence(node: FormulaNode): number {
  switch (node.t) {
    case 'bin':
      return BINARY_PRECEDENCE[node.op];
    case 'pct':
      return PERCENT_PRECEDENCE;
    case 'unary':
      return UNARY_PRECEDENCE;
    default:
      return ATOM_PRECEDENCE;
  }
}

/**
 * Renders a formula tree back to A1 text, with a leading "=".
 * Addresses are computed from the current layout. A reference whose row, column or sheet no
 * longer exists renders as `#REF!`.
 */
export interface RenderOptions {
  /**
   * Write a `"` inside a text literal as `CHAR(34)` instead of `""`. Needed for HyperFormula,
   * which does not accept doubled quotes. Default false (Excel syntax).
   */
  quotesAsChar?: boolean;
}

export function renderFormula(
  ast: FormulaNode,
  ctx: FormulaContext,
  options: RenderOptions = {},
): string {
  return '=' + renderNode(ast, ctx, options);
}

function renderText(text: string, options: RenderOptions): string {
  if (!options.quotesAsChar || !text.includes('"')) return `"${text.replace(/"/g, '""')}"`;
  const parts = text.split('"').map((part) => `"${part}"`);
  return `(${parts.join('&CHAR(34)&')})`;
}

function renderNode(node: FormulaNode, ctx: FormulaContext, options: RenderOptions): string {
  switch (node.t) {
    case 'num':
      return String(node.v);
    case 'str':
      return renderText(node.v, options);
    case 'bool':
      return node.v ? 'TRUE' : 'FALSE';
    case 'err':
      return node.v;
    case 'empty':
      return '';
    case 'name':
      return node.v;
    case 'ref':
      return renderRef(node.sheet, node, ctx) ?? '#REF!';
    case 'range':
      return renderRange(node.sheet, node.from, node.to, ctx) ?? '#REF!';
    case 'cols':
    case 'rows':
      return renderLines(node, ctx) ?? '#REF!';
    case 'unary':
      return node.op + wrapIf(node.arg, precedence(node.arg) < UNARY_PRECEDENCE, ctx, options);
    case 'pct':
      return wrapIf(node.arg, precedence(node.arg) < PERCENT_PRECEDENCE, ctx, options) + '%';
    case 'bin': {
      const p = BINARY_PRECEDENCE[node.op];
      const left = wrapIf(node.left, precedence(node.left) < p, ctx, options);
      // Operators are left-associative, so an equal-precedence right operand needs parentheses.
      const right = wrapIf(node.right, precedence(node.right) <= p, ctx, options);
      return left + node.op + right;
    }
    case 'call':
      return `${node.name}(${node.args.map((arg) => renderNode(arg, ctx, options)).join(',')})`;
  }
}

function wrapIf(
  node: FormulaNode,
  condition: boolean,
  ctx: FormulaContext,
  options: RenderOptions,
): string {
  const text = renderNode(node, ctx, options);
  return condition ? `(${text})` : text;
}

function sheetPrefix(sheet: IndexedSheet, qualified: boolean): string {
  if (!qualified) return '';
  const simple = /^[A-Za-z_][A-Za-z0-9_]*$/.test(sheet.name);
  // Names that look like cell references ("Q1") or contain a dot must be quoted.
  const looksLikeCell = /^[A-Za-z]{1,3}[0-9]+$/.test(sheet.name);
  const needsQuotes = !simple || looksLikeCell;
  return (needsQuotes ? `'${sheet.name.replace(/'/g, "''")}'` : sheet.name) + '!';
}

function address(ref: CellRef, sheet: IndexedSheet): string | null {
  const row = sheet.rowIndex.get(ref.row);
  const col = sheet.colIndex.get(ref.col);
  if (row === undefined || col === undefined) return null;
  return formatAddress(row, col, ref.absRow === true, ref.absCol === true);
}

function resolveSheet(sheetId: string | undefined, ctx: FormulaContext): IndexedSheet | undefined {
  return ctx.sheetById(sheetId ?? ctx.currentSheetId);
}

function renderRef(sheetId: string | undefined, ref: CellRef, ctx: FormulaContext): string | null {
  const sheet = resolveSheet(sheetId, ctx);
  if (!sheet) return null;
  const text = address(ref, sheet);
  return text === null ? null : sheetPrefix(sheet, sheetId !== undefined) + text;
}

function renderLines(
  node: Extract<FormulaNode, { t: 'cols' | 'rows' }>,
  ctx: FormulaContext,
): string | null {
  const sheet = resolveSheet(node.sheet, ctx);
  if (!sheet) return null;
  const index = node.t === 'cols' ? sheet.colIndex : sheet.rowIndex;
  const a = index.get(node.from);
  const b = index.get(node.to);
  if (a === undefined || b === undefined) return null;
  const label = (i: number) => (node.t === 'cols' ? colToLetters(i) : String(i + 1));
  const text = `${node.absFrom ? '$' : ''}${label(a)}:${node.absTo ? '$' : ''}${label(b)}`;
  return sheetPrefix(sheet, node.sheet !== undefined) + text;
}

function renderRange(
  sheetId: string | undefined,
  from: CellRef,
  to: CellRef,
  ctx: FormulaContext,
): string | null {
  const sheet = resolveSheet(sheetId, ctx);
  if (!sheet) return null;
  const a = address(from, sheet);
  const b = address(to, sheet);
  if (a === null || b === null) return null;
  return `${sheetPrefix(sheet, sheetId !== undefined)}${a}:${b}`;
}
