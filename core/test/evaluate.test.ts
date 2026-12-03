import { HyperFormula } from 'hyperformula';
import { describe, expect, it } from 'vitest';
import {
  createSequentialIdGenerator,
  deleteRows,
  evaluateSnapshot,
  insertRows,
  setCell,
  setNamedRange,
  SUPPORTED_FUNCTIONS,
  type CalcValue,
} from '../src/index';
import { Model } from './calc-helpers';

function valueAt(model: Model, snapshot: string, sheet: string, address: string): CalcValue {
  const a = model.addr(sheet, address);
  return evaluateSnapshot(model.store, snapshot).getValue(a.sheet, a.row, a.col);
}

describe('evaluateSnapshot', () => {
  it('computes numbers, text and booleans', () => {
    const m = new Model([
      {
        name: 'S',
        rows: 5,
        cols: 5,
        cells: {
          A1: 2,
          A2: 3,
          A3: '=A1*A2+1',
          B1: 'hello',
          B2: true,
          B3: '=B1&" world"',
          C1: '=SUM(A1:A3)',
        },
      },
    ]);
    const ev = evaluateSnapshot(m.store, m.snapshot);
    const get = (address: string) => {
      const a = m.addr('S', address);
      return ev.getValue(a.sheet, a.row, a.col);
    };
    expect(get('A3')).toBe(7);
    expect(get('B1')).toBe('hello');
    expect(get('B2')).toBe(true);
    expect(get('B3')).toBe('hello world');
    expect(get('C1')).toBe(12);
    expect(get('E5')).toBeNull();
    expect(ev.warnings).toEqual([]);
  });

  it('keeps text that looks like a number, a boolean or a formula as text', () => {
    const m = new Model([
      { name: 'S', rows: 3, cols: 3, cells: { A1: '123', A3: 'TRUE', B1: '1/2/2020', B2: '' } },
    ]);
    const ev = evaluateSnapshot(m.store, m.snapshot);
    const get = (address: string) => {
      const a = m.addr('S', address);
      return ev.getValue(a.sheet, a.row, a.col);
    };
    expect(get('A1')).toBe('123');
    expect(get('A3')).toBe('TRUE');
    expect(get('B1')).toBe('1/2/2020');
    expect(get('B2')).toBe('');
  });

  it('stores a literal string that starts with "=" as text, not a formula', () => {
    const m = new Model([{ name: 'S', rows: 2, cols: 2 }]);
    const a = m.addr('S', 'A1');
    const snap = setCell(m.store, m.snapshot, a.sheet, a.row, a.col, { value: '=1+2' });
    expect(evaluateSnapshot(m.store, snap).getValue(a.sheet, a.row, a.col)).toBe('=1+2');
  });

  it('regression: text and formula strings containing double quotes evaluate correctly', () => {
    const m = new Model([
      {
        name: 'S',
        rows: 3,
        cols: 2,
        cells: { A1: 'He said "yes"', A2: '=A1&" and ""no"""', A3: '="""quoted"""' },
      },
    ]);
    const ev = evaluateSnapshot(m.store, m.snapshot);
    const get = (address: string) => {
      const a = m.addr('S', address);
      return ev.getValue(a.sheet, a.row, a.col);
    };
    expect(get('A1')).toBe('He said "yes"');
    expect(get('A2')).toBe('He said "yes" and "no"');
    expect(get('A3')).toBe('"quoted"');
  });

  it('regression: keeps exact numbers (no rounding of tiny values or float sums)', () => {
    const m = new Model([
      {
        name: 'S',
        rows: 3,
        cols: 2,
        cells: { A1: -5e-324, A2: 1e-300, A3: '=0.1+0.2', B1: '=A2*1' },
      },
    ]);
    const ev = evaluateSnapshot(m.store, m.snapshot);
    const get = (address: string) => {
      const a = m.addr('S', address);
      return ev.getValue(a.sheet, a.row, a.col);
    };
    expect(get('A1')).toBe(-5e-324);
    expect(get('A2')).toBe(1e-300);
    expect(get('B1')).toBe(1e-300);
    expect(get('A3')).toBe(0.1 + 0.2);
  });

  it('reports errors as values', () => {
    const m = new Model([
      { name: 'S', rows: 3, cols: 3, cells: { A1: '=1/0', A2: '=FANCYFUNC(1)', A3: '=A1+1' } },
    ]);
    const ev = evaluateSnapshot(m.store, m.snapshot);
    const get = (address: string) => {
      const a = m.addr('S', address);
      return ev.getValue(a.sheet, a.row, a.col);
    };
    expect(get('A1')).toEqual({ error: '#DIV/0!' });
    expect(get('A2')).toEqual({ error: '#NAME?' });
    expect(get('A3')).toEqual({ error: '#DIV/0!' });
    expect(ev.unsupportedFunctions).toEqual(['FANCYFUNC']);
  });

  it('resolves references across sheets, even when sheets share a name', () => {
    const m = new Model([
      { name: 'Data', rows: 3, cols: 3, cells: { A1: 10, A2: 20 } },
      {
        name: 'My Sheet',
        rows: 3,
        cols: 3,
        cells: { A1: '=Data!A1+Data!A2', B1: '=SUM(Data!A1:A2)' },
      },
      { name: 'My Sheet', rows: 2, cols: 2 },
    ]);
    expect(valueAt(m, m.snapshot, 'My Sheet', 'A1')).toBe(30);
    expect(valueAt(m, m.snapshot, 'My Sheet', 'B1')).toBe(30);
  });

  it('follows rows that are inserted, moved or deleted (formulas point at IDs)', () => {
    const m = new Model([
      {
        name: 'S',
        rows: 6,
        cols: 2,
        cells: { A1: 1, A2: 2, A3: 3, B1: '=SUM(A1:A3)', B5: '=SUM(A1:A3)' },
      },
    ]);
    const sheet = m.sheet('S');
    const newId = createSequentialIdGenerator('Y');

    // A new row inside the range counts toward the SUM once it has a value.
    const rowId = newId();
    let snap = insertRows(m.store, m.snapshot, sheet.id, 1, [rowId]);
    snap = m.setIn(snap, 'S', 'A2', null); // untouched original cell (now at A3) keeps its value
    const a = m.addr('S', 'B1');
    snap = setCell(m.store, snap, sheet.id, rowId, sheet.cols[0]!, { value: 100 });
    expect(evaluateSnapshot(m.store, snap).getValue(a.sheet, a.row, a.col)).toBe(104);

    // Deleting a row that the range points at turns the formula into #REF!.
    const gone = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[0]!]);
    const b5 = m.addr('S', 'B5');
    expect(evaluateSnapshot(m.store, gone).getValue(b5.sheet, b5.row, b5.col)).toEqual({
      error: '#REF!',
    });
  });

  it('supports named ranges, and ignores broken ones with a warning', () => {
    const m = new Model([
      { name: 'S', rows: 4, cols: 3, cells: { A1: 1, A2: 2, A3: 3, C1: '=SUM(prices)' } },
    ]);
    const sheet = m.sheet('S');
    let snap = setNamedRange(m.store, m.snapshot, 'prices', {
      kind: 'range',
      sheet: sheet.id,
      from: { row: sheet.rows[0]!, col: sheet.cols[0]! },
      to: { row: sheet.rows[2]!, col: sheet.cols[0]! },
    });
    snap = setNamedRange(m.store, snap, 'bad name', { kind: 'value', value: 1 });
    snap = setNamedRange(m.store, snap, 'garbage', { nope: true });
    const ev = evaluateSnapshot(m.store, snap);
    const c1 = m.addr('S', 'C1');
    expect(ev.getValue(c1.sheet, c1.row, c1.col)).toBe(6);
    expect(ev.warnings.sort()).toEqual([
      'Named range "bad name" is not valid and was ignored',
      'Named range "garbage" is not valid and was ignored',
    ]);
  });

  it('warns about unreadable formulas and shows #VALUE! for them', () => {
    const m = new Model([{ name: 'S', rows: 2, cols: 2 }]);
    const a = m.addr('S', 'A1');
    const snap = setCell(m.store, m.snapshot, a.sheet, a.row, a.col, {
      value: null,
      formula: { t: 'bogus' },
    });
    const ev = evaluateSnapshot(m.store, snap);
    expect(ev.getValue(a.sheet, a.row, a.col)).toEqual({ error: '#VALUE!' });
    expect(ev.warnings[0]).toMatch(/unknown node type/);
  });

  it('computes whole-column and whole-row references', () => {
    const m = new Model([
      {
        name: 'S',
        rows: 4,
        cols: 4,
        cells: { A1: 1, A2: 2, A3: 3, B4: 10, C4: 20, D1: '=SUM(A:A)', D2: '=SUM(4:4)' },
      },
    ]);
    expect(valueAt(m, m.snapshot, 'S', 'D1')).toBe(6);
    expect(valueAt(m, m.snapshot, 'S', 'D2')).toBe(30);
  });

  it('handles an empty workbook and sheets with no rows or columns', () => {
    const empty = new Model([]);
    expect(evaluateSnapshot(empty.store, empty.snapshot).layouts).toEqual([]);
    const flat = new Model([{ name: 'Flat', rows: 0, cols: 0 }]);
    expect(evaluateSnapshot(flat.store, flat.snapshot).values.get(flat.sheets[0]!.id)).toEqual([]);
  });
});

describe('supported function list', () => {
  it('only lists functions the calculation engine actually provides', () => {
    const registered = new Set(HyperFormula.getRegisteredFunctionNames('enGB'));
    const missing = [...SUPPORTED_FUNCTIONS].filter((name) => !registered.has(name));
    expect(missing).toEqual([]);
  });
});
