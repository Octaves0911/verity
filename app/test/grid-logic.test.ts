import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseTsv, toTsv } from '../src/lib/grid/clipboard';
import { addressOf, areaLabel, colLetters, parseAddress } from '../src/lib/grid/geometry';
import { navigate, selectedArea, selectionAt, type Selection } from '../src/lib/grid/selection';

const bounds = { rows: 100, cols: 26 };
const at = (row: number, col: number) => selectionAt({ row, col });

describe('geometry', () => {
  it('names columns and cells like a spreadsheet', () => {
    expect(colLetters(0)).toBe('A');
    expect(colLetters(25)).toBe('Z');
    expect(colLetters(26)).toBe('AA');
    expect(colLetters(701)).toBe('ZZ');
    expect(addressOf({ row: 3, col: 1 })).toBe('B4');
    expect(areaLabel({ row0: 0, row1: 2, col0: 0, col1: 1 })).toBe('A1:B3');
    expect(areaLabel({ row0: 4, row1: 4, col0: 2, col1: 2 })).toBe('C5');
    expect(parseAddress(' b12 ')).toEqual({ row: 11, col: 1 });
    expect(parseAddress('AA1')).toEqual({ row: 0, col: 26 });
    expect(parseAddress('A0')).toBeNull();
    expect(parseAddress('hello')).toBeNull();
  });
});

describe('keyboard navigation', () => {
  it('moves with arrows and stops at the edges', () => {
    expect(navigate(at(0, 0), { key: 'ArrowDown' }, bounds, 20)?.active).toEqual({
      row: 1,
      col: 0,
    });
    expect(navigate(at(0, 0), { key: 'ArrowUp' }, bounds, 20)?.active).toEqual({ row: 0, col: 0 });
    expect(navigate(at(5, 5), { key: 'ArrowLeft', mod: true }, bounds, 20)?.active).toEqual({
      row: 5,
      col: 0,
    });
    expect(navigate(at(5, 5), { key: 'ArrowDown', mod: true }, bounds, 20)?.active).toEqual({
      row: 99,
      col: 5,
    });
    expect(navigate(at(5, 5), { key: 'Home', mod: true }, bounds, 20)?.active).toEqual({
      row: 0,
      col: 0,
    });
    expect(navigate(at(5, 5), { key: 'End' }, bounds, 20)?.active).toEqual({ row: 5, col: 25 });
    expect(navigate(at(5, 5), { key: 'PageDown' }, bounds, 20)?.active).toEqual({
      row: 25,
      col: 5,
    });
    expect(navigate(at(5, 5), { key: 'PageUp' }, bounds, 20)?.active).toEqual({ row: 0, col: 5 });
    expect(navigate(at(0, 0), { key: 'x' }, bounds, 20)).toBeNull();
  });

  it('regression: Shift+arrow after Enter inside a range keeps the active cell selected', () => {
    let sel = navigate(at(0, 0), { key: 'PageDown' }, { rows: 2, cols: 1 }, 20)!;
    sel = navigate(sel, { key: 'ArrowUp', shift: true }, { rows: 2, cols: 1 }, 20)!;
    sel = navigate(sel, { key: 'Enter' }, { rows: 2, cols: 1 }, 20)!;
    sel = navigate(sel, { key: 'ArrowDown', shift: true }, { rows: 2, cols: 1 }, 20)!;
    expect(selectedArea(sel)).toEqual({ row0: 0, row1: 1, col0: 0, col1: 0 });
    expect(sel.active).toEqual({ row: 0, col: 0 });
  });

  it('extends the range with Shift and keeps the active cell', () => {
    let sel: Selection = at(2, 2);
    sel = navigate(sel, { key: 'ArrowDown', shift: true }, bounds, 20)!;
    sel = navigate(sel, { key: 'ArrowRight', shift: true }, bounds, 20)!;
    expect(sel.active).toEqual({ row: 2, col: 2 });
    expect(selectedArea(sel)).toEqual({ row0: 2, row1: 3, col0: 2, col1: 3 });
    sel = navigate(sel, { key: 'ArrowUp', shift: true }, bounds, 20)!;
    sel = navigate(sel, { key: 'ArrowUp', shift: true }, bounds, 20)!;
    expect(selectedArea(sel)).toEqual({ row0: 1, row1: 2, col0: 2, col1: 3 });
    // A plain arrow collapses the range.
    expect(selectedArea(navigate(sel, { key: 'ArrowDown' }, bounds, 20)!)).toEqual({
      row0: 3,
      row1: 3,
      col0: 2,
      col1: 2,
    });
  });

  it('Tab and Enter move across and down, wrapping inside a selected range', () => {
    expect(navigate(at(1, 1), { key: 'Tab' }, bounds, 20)?.active).toEqual({ row: 1, col: 2 });
    expect(navigate(at(1, 1), { key: 'Tab', shift: true }, bounds, 20)?.active).toEqual({
      row: 1,
      col: 0,
    });
    expect(navigate(at(1, 1), { key: 'Enter' }, bounds, 20)?.active).toEqual({ row: 2, col: 1 });
    const range: Selection = {
      active: { row: 0, col: 1 },
      anchor: { row: 0, col: 0 },
      head: { row: 1, col: 1 },
    };
    const next = navigate(range, { key: 'Tab' }, bounds, 20)!;
    expect(next.active).toEqual({ row: 1, col: 0 });
    expect(selectedArea(next)).toEqual(selectedArea(range));
    const wrapped = navigate(
      { ...range, active: { row: 1, col: 1 } },
      { key: 'Enter' },
      bounds,
      20,
    )!;
    expect(wrapped.active).toEqual({ row: 0, col: 0 });
  });

  it('never leaves the sheet, whatever keys are pressed', () => {
    const keyArb = fc.record({
      key: fc.constantFrom(
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'Home',
        'End',
        'PageUp',
        'PageDown',
        'Tab',
        'Enter',
      ),
      shift: fc.boolean(),
      mod: fc.boolean(),
    });
    fc.assert(
      fc.property(
        fc.array(keyArb, { maxLength: 40 }),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 1, max: 8 }),
        (keys, rows, cols) => {
          let sel = at(0, 0);
          for (const key of keys) sel = navigate(sel, key, { rows, cols }, 3) ?? sel;
          for (const p of [sel.active, sel.anchor, sel.head]) {
            expect(p.row).toBeGreaterThanOrEqual(0);
            expect(p.row).toBeLessThan(rows);
            expect(p.col).toBeGreaterThanOrEqual(0);
            expect(p.col).toBeLessThan(cols);
          }
          const area = selectedArea(sel);
          expect(sel.active.row >= area.row0 && sel.active.row <= area.row1).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('clipboard text', () => {
  it('reads what Excel and Google Sheets put on the clipboard', () => {
    expect(parseTsv('a\tb\r\n1\t2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseTsv('"multi\nline"\t"say ""hi"""')).toEqual([['multi\nline', 'say "hi"']]);
    expect(parseTsv('single')).toEqual([['single']]);
    expect(parseTsv('a\t\tc')).toEqual([['a', '', 'c']]);
  });

  it('round-trips any grid of text', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(fc.string({ maxLength: 8 }), { minLength: 1, maxLength: 4 }), {
          minLength: 1,
          maxLength: 4,
        }),
        (grid) => {
          const width = Math.max(...grid.map((r) => r.length));
          // A last row that is a single empty field looks exactly like a trailing line break (in
          // Excel's format too), so it cannot be told apart.
          if (width === 1 && grid[grid.length - 1]![0] === '') return;
          const rect = grid.map((r) => [...r, ...Array(width - r.length).fill('')]);
          expect(parseTsv(toTsv(rect))).toEqual(rect);
        },
      ),
      { numRuns: 300 },
    );
  });
});
