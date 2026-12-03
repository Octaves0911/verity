import { describe, expect, it } from 'vitest';
import {
  colToLetters,
  createFormulaContext,
  findDanglingTargets,
  formatAddress,
  formulaFromJson,
  formulaToJson,
  lettersToCol,
  parseAddress,
  parseFormula,
  renderFormula,
  tokenize,
  unsupportedFunctions,
  type FormulaNode,
} from '../src/index';
import { budget, contextFor, idsOf, mySheet, q1Sheet } from './formula-fixture';

const ctx = contextFor();

function parse(text: string): FormulaNode {
  const result = parseFormula(text, ctx);
  if (!result.ok) throw new Error(`Parse failed: ${result.error}`);
  return result.ast;
}

const roundTrip = (text: string) => renderFormula(parse(text), ctx);

describe('addresses', () => {
  it('converts column letters both ways', () => {
    expect(colToLetters(0)).toBe('A');
    expect(colToLetters(25)).toBe('Z');
    expect(colToLetters(26)).toBe('AA');
    expect(colToLetters(16383)).toBe('XFD');
    expect(lettersToCol('aa')).toBe(26);
    expect(lettersToCol('XFE')).toBe(-1);
    for (let i = 0; i < 2000; i++) expect(lettersToCol(colToLetters(i))).toBe(i);
  });

  it('parses and formats addresses', () => {
    expect(parseAddress('$B$12')).toEqual({ col: 1, row: 11, absCol: true, absRow: true });
    expect(parseAddress('A0')).toBeNull();
    expect(parseAddress('A1048577')).toBeNull();
    expect(formatAddress(11, 1, true, false)).toBe('B$12');
  });
});

describe('parseFormula', () => {
  it('stores references as IDs, not addresses', () => {
    const ast = parse('=B4*C2');
    expect(ast).toEqual({
      t: 'bin',
      op: '*',
      left: { t: 'ref', ...idsOf(budget, 3, 1) },
      right: { t: 'ref', ...idsOf(budget, 1, 2) },
    });
    expect(JSON.stringify(ast)).not.toMatch(/B4|C2/);
  });

  it('renders back to the same A1 text', () => {
    for (const text of [
      '=A1+B2',
      '=SUM(A1:B2)',
      '=$A$1+B$2+$C3',
      '=IF(A1>=10,"big","small")',
      "='My Sheet'!A1+'My Sheet'!B2:C3",
      "='Q1'!A1",
      '=(1+2)*3',
      '=1-(2-3)',
      '=-2^2',
      '=2^-3',
      '=50%+A1',
      '=A1&" units"',
      '=SUM(A1,,B1)',
      '=NOW()',
      '=rate*A1',
      '=#REF!+1',
      '=SUM(A:A)',
      '=SUM($B:$C)+SUM(2:$4)',
      "=SUM('My Sheet'!A:B)",
      '=COUNTA(Budget!3:3)',
    ]) {
      expect(roundTrip(text)).toBe(text);
    }
  });

  it('follows Excel precedence and associativity', () => {
    expect(parse('=1+2*3')).toMatchObject({ op: '+', right: { op: '*' } });
    expect(parse('=2^3^2')).toMatchObject({ op: '^', left: { op: '^' }, right: { v: 2 } });
    expect(parse('=-2^2')).toMatchObject({ op: '^', left: { t: 'unary' } });
    expect(parse('=1+2=3')).toMatchObject({ op: '=', left: { op: '+' } });
    expect(parse('=A1&B1+1')).toMatchObject({ op: '&', right: { op: '+' } });
  });

  it('accepts text with or without the equals sign, any case, and extra spaces', () => {
    expect(parse(' =  sum( a1 : b2 ) ')).toEqual(parse('SUM(A1:B2)'));
  });

  it('reads strings with doubled quotes, booleans and error literals', () => {
    expect(parse('="say ""hi"""')).toEqual({ t: 'str', v: 'say "hi"' });
    expect(parse('=true')).toEqual({ t: 'bool', v: true });
    expect(parse('=#n/a')).toEqual({ t: 'err', v: '#N/A' });
  });

  it('reads numbers with decimals and exponents', () => {
    expect(parse('=1.5e3')).toEqual({ t: 'num', v: 1500 });
    expect(parse('=.5')).toEqual({ t: 'num', v: 0.5 });
    expect(parse('=1E-2')).toEqual({ t: 'num', v: 0.01 });
  });

  it('treats functions with digits as calls, not cell references', () => {
    expect(parse('=LOG10(100)')).toMatchObject({ t: 'call', name: 'LOG10' });
    expect(parse('=STDEV.S(A1:A3)')).toMatchObject({ t: 'call', name: 'STDEV.S' });
  });

  it('resolves sheet-qualified references, including names that look like cells', () => {
    expect(parse("='My Sheet'!B2")).toEqual({
      t: 'ref',
      sheet: mySheet.id,
      ...idsOf(mySheet, 1, 1),
    });
    expect(parse('=q1!A1')).toEqual({ t: 'ref', sheet: q1Sheet.id, ...idsOf(q1Sheet, 0, 0) });
    expect(roundTrip('=q1!A1')).toBe("='Q1'!A1");
  });

  it('represents empty arguments explicitly', () => {
    expect(parse('=IF(A1,,2)')).toMatchObject({
      args: [{ t: 'ref' }, { t: 'empty' }, { t: 'num', v: 2 }],
    });
    expect(parse('=NOW()')).toEqual({ t: 'call', name: 'NOW', args: [] });
  });

  it('reports syntax errors with a position instead of throwing', () => {
    const cases: Array<[string, RegExp]> = [
      ['=', /empty/i],
      ['=1+', /ended/i],
      ['=SUM(A1', /\)/],
      ['=1 2', /Unexpected/],
      ['="abc', /Unterminated/],
      ['=Nope!A1', /Unknown sheet/],
      ['=ZZ999', /outside sheet/],
      ['=A1:5', /cell reference/],
      ['=1+*2', /Unexpected/],
      ['=@', /Unexpected character/],
    ];
    for (const [text, pattern] of cases) {
      const result = parseFormula(text, ctx);
      expect(result.ok, text).toBe(false);
      if (!result.ok) {
        expect(result.error, text).toMatch(pattern);
        expect(result.position).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('whole columns and rows', () => {
  it('stores whole-column and whole-row references as IDs', () => {
    expect(parse('=SUM(B:C)')).toEqual({
      t: 'call',
      name: 'SUM',
      args: [{ t: 'cols', from: budget.cols[1], to: budget.cols[2] }],
    });
    expect(parse('=SUM($2:5)')).toMatchObject({
      args: [{ t: 'rows', from: budget.rows[1], to: budget.rows[4], absFrom: true }],
    });
  });

  it('follows column inserts and deletes', () => {
    const ast = parse('=SUM(B:C)');
    const inserted = { ...budget, cols: ['NEWCOL', ...budget.cols] };
    expect(renderFormula(ast, createFormulaContext([inserted], budget.id))).toBe('=SUM(C:D)');
    const deleted = { ...budget, cols: budget.cols.filter((id) => id !== budget.cols[2]) };
    const ctxDeleted = createFormulaContext([deleted], budget.id);
    expect(renderFormula(ast, ctxDeleted)).toBe('=SUM(#REF!)');
    expect(findDanglingTargets(ast, ctxDeleted)).toEqual([
      { sheet: budget.id, row: null, col: budget.cols[2] },
    ]);
  });

  it('rejects columns and rows outside the sheet', () => {
    expect(parseFormula('=SUM(A:ZZ)', ctx)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/outside/),
    });
    expect(parseFormula('=SUM(1:999)', ctx)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/outside/),
    });
  });

  it('does not confuse line ranges with cells, names or functions', () => {
    expect(tokenize('A1:B2').map((t) => t.kind)).toEqual(['cell', 'colon', 'cell', 'eof']);
    expect(tokenize('A:B').map((t) => t.kind)).toEqual(['colrange', 'eof']);
    expect(tokenize('2:3').map((t) => t.kind)).toEqual(['rowrange', 'eof']);
    expect(tokenize('LOG10(1)').map((t) => t.kind)).toEqual(['ident', 'lp', 'num', 'rp', 'eof']);
    expect(tokenize('1.5:2').map((t) => t.kind)[0]).toBe('num');
  });

  it('round-trips through JSON validation', () => {
    const ast = parse("=SUM('My Sheet'!$A:B)+SUM(3:4)");
    expect(formulaFromJson(JSON.parse(JSON.stringify(formulaToJson(ast))))).toEqual(ast);
    expect(() => formulaFromJson({ t: 'cols', from: 'x' })).toThrow(/from and to/);
  });
});

describe('tokenizer', () => {
  it('does not read a sheet name like Q1 as a cell when it is followed by "!"', () => {
    expect(tokenize('Q1!A1').map((t) => t.kind)).toEqual(['ident', 'bang', 'cell', 'eof']);
  });
});

describe('structure changes', () => {
  it('keeps pointing at the same cells when rows are inserted above', () => {
    const ast = parse('=SUM(A2:A4)+B3');
    const shifted = { ...budget, rows: ['NEW1', 'NEW2', ...budget.rows] };
    const shiftedCtx = createFormulaContext([shifted, mySheet, q1Sheet], budget.id);
    expect(renderFormula(ast, ctx)).toBe('=SUM(A2:A4)+B3');
    expect(renderFormula(ast, shiftedCtx)).toBe('=SUM(A4:A6)+B5');
  });

  it('expands a range when a row is inserted inside it', () => {
    const ast = parse('=SUM(A1:A3)');
    const inserted = { ...budget, rows: [budget.rows[0]!, 'MID', ...budget.rows.slice(1)] };
    const newCtx = createFormulaContext([inserted], budget.id);
    expect(renderFormula(ast, newCtx)).toBe('=SUM(A1:A4)');
  });

  it('renders references to deleted rows as #REF! and reports them', () => {
    const ast = parse('=A1+A2');
    const deleted = { ...budget, rows: budget.rows.filter((id) => id !== budget.rows[1]) };
    const newCtx = createFormulaContext([deleted], budget.id);
    expect(renderFormula(ast, newCtx)).toBe('=A1+#REF!');
    expect(findDanglingTargets(ast, newCtx)).toEqual([
      { sheet: budget.id, ...idsOf(budget, 1, 0) },
    ]);
    expect(findDanglingTargets(ast, ctx)).toEqual([]);
  });

  it('renders references to a deleted sheet as #REF!', () => {
    const ast = parse("='My Sheet'!A1");
    const newCtx = createFormulaContext([budget], budget.id);
    expect(renderFormula(ast, newCtx)).toBe('=#REF!');
  });
});

describe('support reporting and validation', () => {
  it('lists unsupported functions', () => {
    expect(unsupportedFunctions(parse('=SUM(A1)+FANCYFUNC(B1)+OTHER(1)'))).toEqual([
      'FANCYFUNC',
      'OTHER',
    ]);
    expect(unsupportedFunctions(parse('=SUM(A1)+IF(TRUE,1,2)'))).toEqual([]);
  });

  it('round-trips through JSON and validates untrusted JSON', () => {
    const ast = parse("=SUM('My Sheet'!A1:B2)*$C$3");
    expect(formulaFromJson(JSON.parse(JSON.stringify(formulaToJson(ast))))).toEqual(ast);
    expect(() => formulaFromJson({ t: 'ref', row: 'x' })).toThrow(/row and col/);
    expect(() => formulaFromJson({ t: 'bin', op: '**', left: null, right: null })).toThrow();
    expect(() => formulaFromJson({ t: 'nope' })).toThrow(/unknown node type/);
    expect(() => formulaFromJson('text')).toThrow(/expected an object/);
  });
});
