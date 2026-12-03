import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  formatValue,
  parseFormula,
  renderFormula,
  translateFormula,
  walkFormula,
  type FormulaNode,
} from '../src/index';
import { contextFor } from './formula-fixture';

const ctx = contextFor();
const parse = (text: string): FormulaNode => {
  const result = parseFormula(text, ctx);
  if (!result.ok) throw new Error(result.error);
  return result.ast;
};
const shift = (text: string, dRow: number, dCol: number) =>
  renderFormula(translateFormula(parse(text), ctx, dRow, dCol), ctx);

describe('translateFormula', () => {
  it('moves relative references and keeps absolute parts', () => {
    expect(shift('=A1*2', 1, 0)).toBe('=A2*2');
    expect(shift('=A1+$B$1+C$1+$D1', 2, 1)).toBe('=B3+$B$1+D$1+$D3');
    expect(shift('=SUM(A1:B2)', 3, 0)).toBe('=SUM(A4:B5)');
    expect(shift("='My Sheet'!B2", 1, 1)).toBe("='My Sheet'!C3");
    expect(shift('=SUM(A:B)+SUM($C:D)', 0, 1)).toBe('=SUM(B:C)+SUM($C:E)');
    expect(shift('=SUM(2:3)', 1, 5)).toBe('=SUM(3:4)');
    expect(shift('=rate*2', 4, 4)).toBe('=rate*2');
  });

  it('turns references pushed off the sheet into #REF!', () => {
    expect(shift('=A1', -1, 0)).toBe('=#REF!');
    expect(shift('=A2+$A$1', 0, -1)).toBe('=#REF!+$A$1');
    expect(shift('=SUM(A1:A3)', -1, 0)).toBe('=SUM(#REF!)');
  });

  it('moving and moving back gives the original formula, when nothing falls off the sheet', () => {
    const textArb = fc.constantFrom(
      '=A1+B2',
      '=SUM($A1:C$3)',
      "='My Sheet'!B2*C3",
      '=SUM(B:C)+SUM(2:4)',
      '=IF(D4>0,E5,$F$6)',
    );
    fc.assert(
      fc.property(
        textArb,
        fc.integer({ min: -3, max: 6 }),
        fc.integer({ min: -3, max: 3 }),
        (text, dRow, dCol) => {
          const moved = translateFormula(parse(text), ctx, dRow, dCol);
          let fellOff = false;
          walkFormula(moved, (node) => {
            if (node.t === 'err') fellOff = true;
          });
          if (fellOff) return;
          expect(translateFormula(moved, ctx, -dRow, -dCol)).toEqual(parse(text));
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('formatValue', () => {
  it('formats numbers the way Excel does', () => {
    expect(formatValue(1234567.891, '#,##0')).toBe('1,234,568');
    expect(formatValue(0.062, '0%')).toBe('6%');
    expect(formatValue(-5000, '#,##0.00')).toBe('-5,000.00');
    expect(formatValue(1 / 3)).toBe('0.333333333');
    expect(formatValue(46000, 'yyyy-mm-dd')).toBe('2025-12-09');
  });

  it('shows text, booleans, errors and blanks as they are', () => {
    expect(formatValue('Rent', '#,##0')).toBe('Rent');
    expect(formatValue(true)).toBe('TRUE');
    expect(formatValue({ error: '#N/A' })).toBe('#N/A');
    expect(formatValue(null)).toBe('');
  });

  it('falls back to plain text for a format it cannot read', () => {
    expect(formatValue(5, '[[[not a format')).toBe('5');
  });
});
