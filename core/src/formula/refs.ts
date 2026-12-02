import type { ColId, RowId, SheetId } from '../types';
import type { Json } from '../canonical';
import {
  ERROR_LITERALS,
  type BinaryOp,
  type CellRef,
  type FormulaContext,
  type FormulaNode,
} from './types';

/** A cell a formula points at, with the sheet resolved. */
export interface FormulaTarget {
  sheet: SheetId;
  row: RowId;
  col: ColId;
}

/** Calls `visit` for every node in the tree, parents before children. */
export function walkFormula(node: FormulaNode, visit: (node: FormulaNode) => void): void {
  visit(node);
  switch (node.t) {
    case 'unary':
    case 'pct':
      walkFormula(node.arg, visit);
      break;
    case 'bin':
      walkFormula(node.left, visit);
      walkFormula(node.right, visit);
      break;
    case 'call':
      for (const arg of node.args) walkFormula(arg, visit);
      break;
    default:
      break;
  }
}

/** Every cell reference (range corners included) in a formula. */
export function collectTargets(ast: FormulaNode, ctx: FormulaContext): FormulaTarget[] {
  const targets: FormulaTarget[] = [];
  const add = (sheet: SheetId | undefined, ref: CellRef) =>
    targets.push({ sheet: sheet ?? ctx.currentSheetId, row: ref.row, col: ref.col });
  walkFormula(ast, (node) => {
    if (node.t === 'ref') add(node.sheet, node);
    else if (node.t === 'range') {
      add(node.sheet, node.from);
      add(node.sheet, node.to);
    }
  });
  return targets;
}

/**
 * References whose sheet, row or column no longer exists in the layout. A formula with
 * dangling references renders them as `#REF!`, and a merge treats them as a conflict.
 */
export function findDanglingTargets(ast: FormulaNode, ctx: FormulaContext): FormulaTarget[] {
  return collectTargets(ast, ctx).filter((target) => {
    const sheet = ctx.sheetById(target.sheet);
    return !sheet || !sheet.rowIndex.has(target.row) || !sheet.colIndex.has(target.col);
  });
}

/** Names of all functions a formula calls (upper case, unique, in order of first use). */
export function collectFunctionNames(ast: FormulaNode): string[] {
  const names: string[] = [];
  walkFormula(ast, (node) => {
    if (node.t === 'call' && !names.includes(node.name)) names.push(node.name);
  });
  return names;
}

/**
 * Validates untrusted JSON (for example from a stored cell) and returns it as a formula tree.
 * Throws a descriptive error if the shape is wrong.
 */
export function formulaFromJson(json: Json): FormulaNode {
  return validate(json, '$');
}

export function formulaToJson(ast: FormulaNode): Json {
  return ast as unknown as Json;
}

const BINARY_OPS = new Set(['+', '-', '*', '/', '^', '&', '=', '<>', '<', '>', '<=', '>=']);

function validate(value: Json, path: string): FormulaNode {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid formula at ${path}: expected an object`);
  }
  const node = value as Record<string, Json>;
  const isString = (v: Json | undefined): v is string => typeof v === 'string';
  const checkRef = (v: Json | undefined, where: string): CellRef => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      throw new Error(`Invalid formula at ${where}: expected a cell reference`);
    }
    const ref = v as Record<string, Json>;
    if (!isString(ref.row) || !isString(ref.col)) {
      throw new Error(`Invalid formula at ${where}: reference needs row and col IDs`);
    }
    const out: CellRef = { row: ref.row, col: ref.col };
    if (ref.absRow === true) out.absRow = true;
    if (ref.absCol === true) out.absCol = true;
    return out;
  };

  switch (node.t) {
    case 'num':
      if (typeof node.v !== 'number' || !Number.isFinite(node.v)) {
        throw new Error(`Invalid formula at ${path}: bad number`);
      }
      return { t: 'num', v: node.v };
    case 'str':
      if (!isString(node.v)) throw new Error(`Invalid formula at ${path}: bad string`);
      return { t: 'str', v: node.v };
    case 'bool':
      if (typeof node.v !== 'boolean') throw new Error(`Invalid formula at ${path}: bad boolean`);
      return { t: 'bool', v: node.v };
    case 'err':
      if (!isString(node.v) || !(ERROR_LITERALS as readonly string[]).includes(node.v)) {
        throw new Error(`Invalid formula at ${path}: unknown error literal`);
      }
      return { t: 'err', v: node.v };
    case 'empty':
      return { t: 'empty' };
    case 'name':
      if (!isString(node.v)) throw new Error(`Invalid formula at ${path}: bad name`);
      return { t: 'name', v: node.v };
    case 'ref': {
      const ref = checkRef(node, path);
      return isString(node.sheet) ? { t: 'ref', sheet: node.sheet, ...ref } : { t: 'ref', ...ref };
    }
    case 'range': {
      const from = checkRef(node.from, `${path}.from`);
      const to = checkRef(node.to, `${path}.to`);
      return isString(node.sheet)
        ? { t: 'range', sheet: node.sheet, from, to }
        : { t: 'range', from, to };
    }
    case 'unary':
      if (node.op !== '-' && node.op !== '+') throw new Error(`Invalid formula at ${path}: bad op`);
      return { t: 'unary', op: node.op, arg: validate(node.arg as Json, `${path}.arg`) };
    case 'pct':
      return { t: 'pct', arg: validate(node.arg as Json, `${path}.arg`) };
    case 'bin':
      if (!isString(node.op) || !BINARY_OPS.has(node.op)) {
        throw new Error(`Invalid formula at ${path}: bad operator`);
      }
      return {
        t: 'bin',
        op: node.op as BinaryOp,
        left: validate(node.left as Json, `${path}.left`),
        right: validate(node.right as Json, `${path}.right`),
      };
    case 'call': {
      if (!isString(node.name) || !Array.isArray(node.args)) {
        throw new Error(`Invalid formula at ${path}: bad call`);
      }
      return {
        t: 'call',
        name: node.name,
        args: node.args.map((arg, i) => validate(arg, `${path}.args[${i}]`)),
      };
    }
    default:
      throw new Error(`Invalid formula at ${path}: unknown node type`);
  }
}
