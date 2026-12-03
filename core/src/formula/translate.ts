import type { CellRef, FormulaContext, FormulaNode, IndexedSheet } from './types';

const REF_ERROR: FormulaNode = { t: 'err', v: '#REF!' };

/**
 * The formula as it reads after copying it `dRow` rows down and `dCol` columns right, the way
 * spreadsheets paste and fill: relative references move by the offset, `$` (absolute) parts stay.
 * A reference pushed off the sheet becomes #REF!.
 *
 * Positions are looked up in `ctx`, so this works on the sheet layout at the time of the copy.
 */
export function translateFormula(
  ast: FormulaNode,
  ctx: FormulaContext,
  dRow: number,
  dCol: number,
): FormulaNode {
  if (dRow === 0 && dCol === 0) return ast;

  const sheetFor = (id: string | undefined): IndexedSheet | undefined =>
    ctx.sheetById(id ?? ctx.currentSheetId);
  const moveCell = (sheet: IndexedSheet, ref: CellRef): CellRef | null => {
    const r = sheet.rowIndex.get(ref.row);
    const c = sheet.colIndex.get(ref.col);
    if (r === undefined || c === undefined) return null;
    const row = sheet.rows[ref.absRow ? r : r + dRow];
    const col = sheet.cols[ref.absCol ? c : c + dCol];
    if (row === undefined || col === undefined) return null;
    const out: CellRef = { row, col };
    if (ref.absRow) out.absRow = true;
    if (ref.absCol) out.absCol = true;
    return out;
  };

  const visit = (node: FormulaNode): FormulaNode => {
    switch (node.t) {
      case 'ref': {
        const sheet = sheetFor(node.sheet);
        const moved = sheet ? moveCell(sheet, node) : null;
        if (!moved) return REF_ERROR;
        return node.sheet ? { t: 'ref', sheet: node.sheet, ...moved } : { t: 'ref', ...moved };
      }
      case 'range': {
        const sheet = sheetFor(node.sheet);
        const from = sheet ? moveCell(sheet, node.from) : null;
        const to = sheet ? moveCell(sheet, node.to) : null;
        if (!from || !to) return REF_ERROR;
        return node.sheet ? { t: 'range', sheet: node.sheet, from, to } : { t: 'range', from, to };
      }
      case 'cols':
      case 'rows': {
        const sheet = sheetFor(node.sheet);
        if (!sheet) return REF_ERROR;
        const index = node.t === 'cols' ? sheet.colIndex : sheet.rowIndex;
        const ids = node.t === 'cols' ? sheet.cols : sheet.rows;
        const delta = node.t === 'cols' ? dCol : dRow;
        const a = index.get(node.from);
        const b = index.get(node.to);
        if (a === undefined || b === undefined) return REF_ERROR;
        const from = ids[node.absFrom ? a : a + delta];
        const to = ids[node.absTo ? b : b + delta];
        if (from === undefined || to === undefined) return REF_ERROR;
        return { ...node, from, to };
      }
      case 'unary':
        return { ...node, arg: visit(node.arg) };
      case 'pct':
        return { ...node, arg: visit(node.arg) };
      case 'bin':
        return { ...node, left: visit(node.left), right: visit(node.right) };
      case 'call':
        return { ...node, args: node.args.map(visit) };
      default:
        return node;
    }
  };
  return visit(ast);
}
