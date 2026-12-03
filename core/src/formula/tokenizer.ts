export type TokenKind =
  | 'num'
  | 'str'
  | 'ident'
  | 'qname'
  | 'cell'
  | 'colrange'
  | 'rowrange'
  | 'err'
  | 'op'
  | 'pct'
  | 'lp'
  | 'rp'
  | 'comma'
  | 'colon'
  | 'bang'
  | 'eof';

export interface Token {
  kind: TokenKind;
  /** Raw text, except `str` and `qname` where it is the unescaped content. */
  text: string;
  pos: number;
}

export class FormulaSyntaxError extends Error {
  constructor(
    message: string,
    public readonly position: number,
  ) {
    super(message);
    this.name = 'FormulaSyntaxError';
  }
}

// A1 reference. The lookahead keeps "LOG10(", "A1B" and "Q1!" from being read as cell references.
const CELL = /^\$?[A-Za-z]{1,3}\$?[0-9]+(?![A-Za-z0-9_.(!])/;
// Whole columns ("A:C", "$A:$B") and whole rows ("2:5"). Checked before cells and identifiers.
const COL_RANGE = /^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![A-Za-z0-9_.(!])/;
const ROW_RANGE = /^\$?[0-9]+:\$?[0-9]+(?![A-Za-z0-9_.])/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_.]*/;
const NUMBER = /^(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/;
const ERROR = /^#(?:REF!|DIV\/0!|N\/A|VALUE!|NAME\?|NUM!|NULL!)/i;
const OPERATORS = ['<>', '<=', '>=', '<', '>', '=', '+', '-', '*', '/', '^', '&'];

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i]!;
    const rest = source.slice(i);

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '"') {
      let j = i + 1;
      let text = '';
      for (;;) {
        if (j >= source.length) throw new FormulaSyntaxError('Unterminated string', i);
        if (source[j] === '"') {
          if (source[j + 1] === '"') {
            text += '"';
            j += 2;
            continue;
          }
          break;
        }
        text += source[j];
        j++;
      }
      tokens.push({ kind: 'str', text, pos: i });
      i = j + 1;
      continue;
    }

    if (ch === "'") {
      let j = i + 1;
      let text = '';
      for (;;) {
        if (j >= source.length) throw new FormulaSyntaxError('Unterminated sheet name', i);
        if (source[j] === "'") {
          if (source[j + 1] === "'") {
            text += "'";
            j += 2;
            continue;
          }
          break;
        }
        text += source[j];
        j++;
      }
      tokens.push({ kind: 'qname', text, pos: i });
      i = j + 1;
      continue;
    }

    if (ch === '#') {
      const match = ERROR.exec(rest);
      if (!match) throw new FormulaSyntaxError('Unknown error literal', i);
      tokens.push({ kind: 'err', text: match[0].toUpperCase(), pos: i });
      i += match[0].length;
      continue;
    }

    const colRange = COL_RANGE.exec(rest);
    if (colRange) {
      tokens.push({ kind: 'colrange', text: colRange[0], pos: i });
      i += colRange[0].length;
      continue;
    }

    const rowRange = ROW_RANGE.exec(rest);
    if (rowRange) {
      tokens.push({ kind: 'rowrange', text: rowRange[0], pos: i });
      i += rowRange[0].length;
      continue;
    }

    const cell = CELL.exec(rest);
    if (cell) {
      tokens.push({ kind: 'cell', text: cell[0], pos: i });
      i += cell[0].length;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      const match = NUMBER.exec(rest);
      if (!match) throw new FormulaSyntaxError(`Invalid number near "${rest.slice(0, 5)}"`, i);
      tokens.push({ kind: 'num', text: match[0], pos: i });
      i += match[0].length;
      continue;
    }

    const ident = IDENT.exec(rest);
    if (ident) {
      tokens.push({ kind: 'ident', text: ident[0], pos: i });
      i += ident[0].length;
      continue;
    }

    const op = OPERATORS.find((candidate) => rest.startsWith(candidate));
    if (op) {
      tokens.push({ kind: 'op', text: op, pos: i });
      i += op.length;
      continue;
    }

    const single: Record<string, TokenKind> = {
      '%': 'pct',
      '(': 'lp',
      ')': 'rp',
      ',': 'comma',
      ':': 'colon',
      '!': 'bang',
    };
    const kind = single[ch];
    if (kind) {
      tokens.push({ kind, text: ch, pos: i });
      i++;
      continue;
    }

    throw new FormulaSyntaxError(`Unexpected character "${ch}"`, i);
  }

  tokens.push({ kind: 'eof', text: '', pos: source.length });
  return tokens;
}
