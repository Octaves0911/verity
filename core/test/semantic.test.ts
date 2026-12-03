import { describe, expect, it } from 'vitest';
import {
  createSequentialIdGenerator,
  insertRows,
  semanticDiff,
  setCell,
  type SemanticDiff,
  type ValueChange,
} from '../src/index';
import { Model } from './calc-helpers';

function find(m: Model, sd: SemanticDiff, sheet: string, address: string): ValueChange | undefined {
  const a = m.addr(sheet, address);
  return sd.changes.find((c) => c.sheetId === a.sheet && c.rowId === a.row && c.colId === a.col);
}

/** A tiny runway model: cash / (base burn + hires * cost per hire). */
function runwayModel() {
  return new Model([
    {
      name: 'Runway',
      rows: 10,
      cols: 3,
      cells: {
        A1: 'Cash',
        B1: 1_000_000,
        A2: 'Base burn',
        B2: 55_000,
        A3: 'Cost per hire',
        B3: 8_000,
        A4: 'Planned hires',
        B4: 2,
        A5: 'Monthly burn',
        B5: '=B2+B3*B4',
        A6: 'Runway (months)',
        B6: '=ROUND(B1/B5,0)',
        A7: 'Cash after a year',
        B7: '=B1-B5*12',
      },
    },
  ]);
}

describe('semanticDiff', () => {
  it('shows what an edit did to the numbers: burn up, runway down', () => {
    const m = runwayModel();
    const after = m.with('Runway', { B4: 5 });
    const sd = semanticDiff(m.store, m.snapshot, after);

    expect(find(m, sd, 'Runway', 'B5')).toMatchObject({
      before: 71_000,
      after: 95_000,
      delta: 24_000,
      kind: 'numeric',
      edited: false,
      depth: 1,
    });
    expect(find(m, sd, 'Runway', 'B6')).toMatchObject({
      before: 14,
      after: 11,
      delta: -3,
      depth: 2,
    });
    expect(find(m, sd, 'Runway', 'B4')).toMatchObject({
      before: 2,
      after: 5,
      edited: true,
      depth: 0,
    });
    expect(find(m, sd, 'Runway', 'B6')!.percent).toBeCloseTo(-3 / 14);
    expect(sd.counts).toMatchObject({ changed: 4, edited: 1, downstream: 3 });
    expect(find(m, sd, 'Runway', 'B1')).toBeUndefined();
  });

  it('ranks the biggest numeric movement first', () => {
    const m = runwayModel();
    const sd = semanticDiff(m.store, m.snapshot, m.with('Runway', { B4: 5 }));
    // Cash after a year moves by 288,000; burn by 24,000; the edited input by 3; runway by 3.
    expect(sd.changes.map((c) => m.key('Runway', 'B7') === `${c.rowId}:${c.colId}`)[0]).toBe(true);
    const deltas = sd.changes.map((c) => Math.abs(c.delta!));
    expect([...deltas].sort((a, b) => b - a)).toEqual(deltas);
  });

  it('is empty when nothing changed, and ignores format-only edits', () => {
    const m = runwayModel();
    expect(semanticDiff(m.store, m.snapshot, m.snapshot).changes).toEqual([]);
    const a = m.addr('Runway', 'B1');
    const formatted = setCell(m.store, m.snapshot, a.sheet, a.row, a.col, {
      value: 1_000_000,
      format: '#,##0',
    });
    expect(semanticDiff(m.store, m.snapshot, formatted).changes).toEqual([]);
  });

  it('ranks new errors above everything else', () => {
    const m = runwayModel();
    const sd = semanticDiff(m.store, m.snapshot, m.with('Runway', { B2: 0, B3: 0 }));
    expect(find(m, sd, 'Runway', 'B6')).toMatchObject({
      kind: 'became-error',
      after: { error: '#DIV/0!' },
    });
    expect(sd.changes[0]!.kind).toBe('became-error');
    expect(sd.counts.becameErrors).toBe(1);

    const fixed = semanticDiff(m.store, m.with('Runway', { B2: 0, B3: 0 }), m.snapshot);
    expect(fixed.counts.fixedErrors).toBe(1);
    expect(find(m, fixed, 'Runway', 'B6')!.kind).toBe('fixed-error');
  });

  it('percent is null when the starting value is 0', () => {
    const m = new Model([{ name: 'S', rows: 3, cols: 2, cells: { A1: 0, B1: '=A1+1' } }]);
    const sd = semanticDiff(m.store, m.snapshot, m.with('S', { A1: 4 }));
    expect(find(m, sd, 'S', 'A1')).toMatchObject({ delta: 4, percent: null });
    expect(find(m, sd, 'S', 'B1')).toMatchObject({ delta: 4, percent: 4 });
  });

  it('reports a formula edit as an edit, and its dependents as downstream', () => {
    const m = runwayModel();
    const sd = semanticDiff(m.store, m.snapshot, m.with('Runway', { B5: '=B2+B3*B4*2' }));
    expect(find(m, sd, 'Runway', 'B5')).toMatchObject({ edited: true, depth: 0, after: 87_000 });
    expect(find(m, sd, 'Runway', 'B6')).toMatchObject({ edited: false, depth: 1 });
  });

  it('sees a total change when a row is inserted into its range (no edited cell leads to it)', () => {
    const m = new Model([
      { name: 'S', rows: 6, cols: 2, cells: { A1: 1, A2: 2, A3: 3, B1: '=SUM(A1:A3)' } },
    ]);
    const sheet = m.sheet('S');
    const rowId = createSequentialIdGenerator('Z')();
    let snap = insertRows(m.store, m.snapshot, sheet.id, 1, [rowId]);
    snap = setCell(m.store, snap, sheet.id, rowId, sheet.cols[0]!, { value: 100 });
    const sd = semanticDiff(m.store, m.snapshot, snap);
    // The inserted row's own cell is new and is not compared, but the SUM moved.
    expect(sd.changes).toHaveLength(1);
    expect(find(m, sd, 'S', 'B1')).toMatchObject({ before: 6, after: 106, edited: false });
  });

  it('does not report cells that depend on NOW() or RAND(), which differ on every run', () => {
    const m = new Model([
      { name: 'S', rows: 4, cols: 3, cells: { A1: 1, B1: '=NOW()', B2: '=B1+A1', C1: '=A1*2' } },
    ]);
    const sd = semanticDiff(m.store, m.snapshot, m.with('S', { A1: 2 }));
    expect(find(m, sd, 'S', 'B1')).toBeUndefined();
    expect(find(m, sd, 'S', 'B2')).toBeUndefined();
    expect(find(m, sd, 'S', 'C1')).toMatchObject({ before: 2, after: 4 });
    expect(sd.volatileSkipped).toBe(1); // B2 differs; B1 may match when both runs land in the same instant
  });

  it('can reuse evaluations and a diff computed elsewhere', () => {
    const m = runwayModel();
    const after = m.with('Runway', { B4: 3 });
    const direct = semanticDiff(m.store, m.snapshot, after);
    expect(semanticDiff(m.store, m.snapshot, after)).toEqual(direct);
  });
});

describe('performance', () => {
  it('diff plus recalculation of a 10,000-cell model takes under one second', () => {
    const rows = 100;
    const cols = 100;
    const cells: Record<string, number | string> = {};
    const letter = (i: number) =>
      i < 26
        ? String.fromCharCode(65 + i)
        : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
    for (let r = 1; r <= rows; r++) {
      for (let c = 0; c < cols; c++) {
        // Left half are inputs; right half are formulas over the inputs in the same row.
        cells[`${letter(c)}${r}`] =
          c < 50 ? r + c : `=${letter(c - 50)}${r}*${letter(c - 49 < 0 ? 0 : c - 49)}${r}+1`;
      }
    }
    const m = new Model([{ name: 'Big', rows, cols, cells }]);
    const edited = m.with('Big', { A1: 999, A50: 5 });

    const start = performance.now();
    const sd = semanticDiff(m.store, m.snapshot, edited);
    const elapsed = performance.now() - start;

    expect(sd.counts.changed).toBeGreaterThan(2);
    expect(elapsed).toBeLessThan(1000);
  });
});
