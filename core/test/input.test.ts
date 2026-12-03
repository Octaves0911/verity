import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cellInputText, objectChildren, parseCellInput, type CellData } from '../src/index';
import { budget, contextFor } from './formula-fixture';

const ctx = contextFor();
const cellOf = (text: string, existing: CellData | null = null) => {
  const result = parseCellInput(text, ctx, existing);
  if (!result.ok) throw new Error(result.error);
  return result.cell;
};

describe('parseCellInput', () => {
  it('reads numbers, percentages, booleans and text', () => {
    expect(cellOf('42')).toEqual({ value: 42 });
    expect(cellOf(' -3.5 ')).toEqual({ value: -3.5 });
    expect(cellOf('1,234.5')).toEqual({ value: 1234.5 });
    expect(cellOf('1e3')).toEqual({ value: 1000 });
    expect(cellOf('12%')).toEqual({ value: 0.12, format: '0%' });
    expect(cellOf('true')).toEqual({ value: true });
    expect(cellOf('FALSE')).toEqual({ value: false });
    expect(cellOf('Rent')).toEqual({ value: 'Rent' });
    expect(cellOf('1,23')).toEqual({ value: '1,23' });
    expect(cellOf('00123')).toEqual({ value: 123 });
    expect(cellOf("'00123")).toEqual({ value: '00123' });
  });

  it('reads formulas and reports syntax errors instead of storing them', () => {
    expect(cellOf('=B4*C2')?.formula).toMatchObject({ t: 'bin', op: '*' });
    expect(parseCellInput('=SUM(A1', ctx)).toMatchObject({
      ok: false,
      error: expect.stringContaining(')'),
    });
    expect(cellOf('=')).toEqual({ value: '=' });
  });

  it('clears the value but keeps the format and note', () => {
    const existing: CellData = { value: 5, format: '0.00', note: 'check' };
    expect(cellOf('', existing)).toEqual({ value: null, format: '0.00', note: 'check' });
    expect(cellOf('7', existing)).toEqual({ value: 7, format: '0.00', note: 'check' });
    expect(cellOf('')).toBeNull();
  });
});

describe('cellInputText', () => {
  it('shows formulas as text and keeps text that looks like something else quoted', () => {
    expect(cellInputText(cellOf('=B4*C2'), ctx)).toBe('=B4*C2');
    expect(cellInputText({ value: '00123' }, ctx)).toBe("'00123");
    expect(cellInputText({ value: 'TRUE' }, ctx)).toBe("'TRUE");
    expect(cellInputText({ value: 'Rent' }, ctx)).toBe('Rent');
    expect(cellInputText({ value: true }, ctx)).toBe('TRUE');
    expect(cellInputText({ value: 1e21 }, ctx)).toBe('1e+21');
    expect(cellInputText(null, ctx)).toBe('');
  });

  it('what the formula bar shows always reads back as the same cell', () => {
    const cellArb: fc.Arbitrary<CellData> = fc.oneof(
      fc
        .double({ noNaN: true, noDefaultInfinity: true })
        .filter((n) => !Object.is(n, -0))
        .map((value) => ({ value })),
      fc
        .string({ maxLength: 10 })
        .filter((s) => s !== '')
        .map((value) => ({ value })),
      fc.boolean().map((value) => ({ value })),
      fc
        .constantFrom('=SUM(A1:B3)', '=A1&"x"', "='My Sheet'!B2*2", '=IF(A1>0,1,-1)')
        .map((text) => cellOf(text)!),
    );
    fc.assert(
      fc.property(cellArb, (cell) => {
        expect(cellOf(cellInputText(cell, ctx))).toEqual(cell);
      }),
      { numRuns: 500 },
    );
  });
});

describe('objectChildren', () => {
  it('lists what each object type points at', () => {
    expect(
      objectChildren({
        type: 'commit',
        snapshot: 's',
        parents: ['p1', 'p2'],
        author: { name: 'a' },
        timestamp: 0,
        message: 'm',
      }),
    ).toEqual(['s', 'p1', 'p2']);
    expect(
      objectChildren({
        type: 'sheet',
        id: budget.id,
        name: 'x',
        rows: 'r',
        cols: 'c',
        buckets: { a: 'b1' },
      }),
    ).toEqual(['r', 'c', 'b1']);
    expect(objectChildren({ type: 'cell', value: 1 })).toEqual([]);
  });
});
