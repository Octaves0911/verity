import { lettersToCol, MAX_ROWS, parseAddress } from './address';
import { FormulaSyntaxError, tokenize, type Token, type TokenKind } from './tokenizer';
import type { BinaryOp, CellRef, FormulaContext, FormulaNode, IndexedSheet } from './types';

export type ParseResult =
  { ok: true; ast: FormulaNode } | { ok: false; error: string; position: number };

/**
 * Parses spreadsheet formula text (with or without the leading "=") into an ID-based tree.
 *
 * Addresses are resolved against `ctx`, which describes the current row and column order.
 * Operator precedence follows Excel: comparison < `&` < `+ -` < `* /` < `^` < `%` < unary minus.
 */
export function parseFormula(text: string, ctx: FormulaContext): ParseResult {
  try {
    return { ok: true, ast: new Parser(tokenize(stripEquals(text)), ctx).parseAll() };
  } catch (error) {
    if (error instanceof FormulaSyntaxError) {
      return { ok: false, error: error.message, position: error.position };
    }
    throw error;
  }
}

function stripEquals(text: string): string {
  const trimmed = text.trimStart();
  return trimmed.startsWith('=') ? trimmed.slice(1) : trimmed;
}

const COMPARISON: BinaryOp[] = ['=', '<>', '<', '>', '<=', '>='];
const ADDITIVE: BinaryOp[] = ['+', '-'];
const MULTIPLICATIVE: BinaryOp[] = ['*', '/'];

class Parser {
  private pos = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly ctx: FormulaContext,
  ) {}

  parseAll(): FormulaNode {
    if (this.peek().kind === 'eof') throw new FormulaSyntaxError('Formula is empty', 0);
    const node = this.parseComparison();
    const next = this.peek();
    if (next.kind !== 'eof') {
      throw new FormulaSyntaxError(`Unexpected "${next.text}"`, next.pos);
    }
    return node;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]!;
  }

  private next(): Token {
    const token = this.peek();
    if (token.kind !== 'eof') this.pos++;
    return token;
  }

  private expect(kind: TokenKind, what: string): Token {
    const token = this.peek();
    if (token.kind !== kind) {
      throw new FormulaSyntaxError(
        `Expected ${what}${token.kind === 'eof' ? ' but the formula ended' : ` but found "${token.text}"`}`,
        token.pos,
      );
    }
    return this.next();
  }

  private matchOp(ops: BinaryOp[]): BinaryOp | null {
    const token = this.peek();
    if (token.kind === 'op' && (ops as string[]).includes(token.text)) {
      this.pos++;
      return token.text as BinaryOp;
    }
    return null;
  }

  private binaryLevel(parseOperand: () => FormulaNode, ops: BinaryOp[]): FormulaNode {
    let left = parseOperand();
    for (;;) {
      const op = this.matchOp(ops);
      if (!op) return left;
      left = { t: 'bin', op, left, right: parseOperand() };
    }
  }

  private parseComparison = (): FormulaNode => this.binaryLevel(this.parseConcat, COMPARISON);
  private parseConcat = (): FormulaNode => this.binaryLevel(this.parseAdditive, ['&']);
  private parseAdditive = (): FormulaNode => this.binaryLevel(this.parseMultiplicative, ADDITIVE);
  private parseMultiplicative = (): FormulaNode =>
    this.binaryLevel(this.parsePower, MULTIPLICATIVE);
  private parsePower = (): FormulaNode => this.binaryLevel(this.parsePercent, ['^']);

  private parsePercent = (): FormulaNode => {
    let node = this.parseUnary();
    while (this.peek().kind === 'pct') {
      this.pos++;
      node = { t: 'pct', arg: node };
    }
    return node;
  };

  private parseUnary = (): FormulaNode => {
    const token = this.peek();
    if (token.kind === 'op' && (token.text === '-' || token.text === '+')) {
      this.pos++;
      return { t: 'unary', op: token.text, arg: this.parseUnary() };
    }
    return this.parsePrimary();
  };

  private parsePrimary(): FormulaNode {
    const token = this.next();
    switch (token.kind) {
      case 'num':
        return { t: 'num', v: Number(token.text) };
      case 'str':
        return { t: 'str', v: token.text };
      case 'err':
        return { t: 'err', v: token.text };
      case 'lp': {
        const inner = this.parseComparison();
        this.expect('rp', '")"');
        return inner;
      }
      case 'cell':
        return this.parseReference(token, undefined);
      case 'colrange':
      case 'rowrange':
        return this.parseLineRange(token, undefined);
      case 'qname':
        return this.parseQualified(token);
      case 'ident':
        if (this.peek().kind === 'lp') return this.parseCall(token);
        if (this.peek().kind === 'bang') return this.parseQualified(token);
        if (/^true$/i.test(token.text)) return { t: 'bool', v: true };
        if (/^false$/i.test(token.text)) return { t: 'bool', v: false };
        return { t: 'name', v: token.text };
      case 'eof':
        throw new FormulaSyntaxError('Formula ended unexpectedly', token.pos);
      default:
        throw new FormulaSyntaxError(`Unexpected "${token.text}"`, token.pos);
    }
  }

  private parseCall(nameToken: Token): FormulaNode {
    this.expect('lp', '"("');
    const args: FormulaNode[] = [];
    if (this.peek().kind === 'rp') {
      this.pos++;
      return { t: 'call', name: nameToken.text.toUpperCase(), args };
    }
    for (;;) {
      const kind = this.peek().kind;
      args.push(kind === 'comma' || kind === 'rp' ? { t: 'empty' } : this.parseComparison());
      if (this.peek().kind === 'comma') {
        this.pos++;
        continue;
      }
      this.expect('rp', '")" or ","');
      return { t: 'call', name: nameToken.text.toUpperCase(), args };
    }
  }

  private parseQualified(sheetToken: Token): FormulaNode {
    this.expect('bang', '"!"');
    const sheet = this.ctx.sheetByName(sheetToken.text);
    if (!sheet) {
      throw new FormulaSyntaxError(`Unknown sheet "${sheetToken.text}"`, sheetToken.pos);
    }
    const next = this.peek();
    if (next.kind === 'colrange' || next.kind === 'rowrange') {
      this.pos++;
      return this.parseLineRange(next, sheet);
    }
    const cell = this.expect('cell', 'a cell reference after "!"');
    return this.parseReference(cell, sheet);
  }

  /** Resolves a cell token (and an optional `:cell` that follows) to IDs. */
  private parseReference(first: Token, qualifier: IndexedSheet | undefined): FormulaNode {
    const sheet = qualifier ?? this.ctx.sheetById(this.ctx.currentSheetId);
    if (!sheet) throw new FormulaSyntaxError('The current sheet is not part of the workbook', 0);
    const sheetField = qualifier ? { sheet: qualifier.id } : {};
    const from = this.resolveCell(first, sheet);

    if (this.peek().kind === 'colon') {
      this.pos++;
      const second = this.expect('cell', 'a cell reference after ":"');
      return { t: 'range', ...sheetField, from, to: this.resolveCell(second, sheet) };
    }
    return { t: 'ref', ...sheetField, ...from };
  }

  /** Resolves "A:C" or "2:5" to the IDs of the first and last column or row. */
  private parseLineRange(token: Token, qualifier: IndexedSheet | undefined): FormulaNode {
    const sheet = qualifier ?? this.ctx.sheetById(this.ctx.currentSheetId);
    if (!sheet) throw new FormulaSyntaxError('The current sheet is not part of the workbook', 0);
    const sheetField = qualifier ? { sheet: qualifier.id } : {};
    const [left, right] = token.text.split(':') as [string, string];
    const absFrom = left.startsWith('$');
    const absTo = right.startsWith('$');
    const marks = {
      ...(absFrom ? { absFrom: true as const } : {}),
      ...(absTo ? { absTo: true as const } : {}),
    };
    const strip = (part: string) => part.replace('$', '');

    if (token.kind === 'colrange') {
      const a = sheet.cols[lettersToCol(strip(left))];
      const b = sheet.cols[lettersToCol(strip(right))];
      if (a === undefined || b === undefined) {
        throw new FormulaSyntaxError(
          `Columns ${token.text} are outside sheet "${sheet.name}"`,
          token.pos,
        );
      }
      return { t: 'cols', ...sheetField, from: a, to: b, ...marks };
    }
    const first = Number(strip(left));
    const last = Number(strip(right));
    const a = first >= 1 && first <= MAX_ROWS ? sheet.rows[first - 1] : undefined;
    const b = last >= 1 && last <= MAX_ROWS ? sheet.rows[last - 1] : undefined;
    if (a === undefined || b === undefined) {
      throw new FormulaSyntaxError(
        `Rows ${token.text} are outside sheet "${sheet.name}"`,
        token.pos,
      );
    }
    return { t: 'rows', ...sheetField, from: a, to: b, ...marks };
  }

  private resolveCell(token: Token, sheet: IndexedSheet): CellRef {
    const address = parseAddress(token.text);
    const row = address ? sheet.rows[address.row] : undefined;
    const col = address ? sheet.cols[address.col] : undefined;
    if (!address || row === undefined || col === undefined) {
      throw new FormulaSyntaxError(
        `Reference ${token.text} is outside sheet "${sheet.name}"`,
        token.pos,
      );
    }
    const ref: CellRef = { row, col };
    if (address.absRow) ref.absRow = true;
    if (address.absCol) ref.absCol = true;
    return ref;
  }
}
