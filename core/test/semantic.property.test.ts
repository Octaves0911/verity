import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { semanticDiff, type ValueChange } from '../src/index';
import { Model } from './calc-helpers';

/** Inputs in column A; formulas chain through B, C and D. */
function chainModel() {
  const cells: Record<string, number | string> = {};
  for (let r = 1; r <= 8; r++) {
    cells[`A${r}`] = r * 10;
    cells[`B${r}`] = `=A${r}*2+1`;
    cells[`D${r}`] = r === 1 ? '=B1+C1' : `=D${r - 1}+B${r}`;
  }
  cells.C1 = '=SUM(A1:A8)';
  cells.C2 = '=IF(C1>100,C1/2,C1*2)';
  cells.E1 = 'untouched label';
  return new Model([{ name: 'Chain', rows: 10, cols: 5, cells }]);
}

const editsArb = fc.array(
  fc.record({ row: fc.integer({ min: 1, max: 8 }), value: fc.integer({ min: -50, max: 500 }) }),
  { maxLength: 6 },
);

const keyOf = (c: ValueChange) => `${c.sheetId}|${c.rowId}|${c.colId}`;

describe('semanticDiff properties', () => {
  it('every changed value is an edit or traces back to one, and nothing else moves', () => {
    const m = chainModel();
    fc.assert(
      fc.property(editsArb, (edits) => {
        let after = m.snapshot;
        for (const e of edits) after = m.setIn(after, 'Chain', `A${e.row}`, e.value);
        const sd = semanticDiff(m.store, m.snapshot, after);

        for (const change of sd.changes) {
          expect(change.edited || change.depth !== null).toBe(true);
          expect(change.depth === 0).toBe(change.edited);
        }
        // The label column does not depend on anything.
        const labelKey = m.key('Chain', 'E1');
        expect(sd.changes.some((c) => `${c.rowId}:${c.colId}` === labelKey)).toBe(false);
        // No edits that change a value, no changes.
        if (after === m.snapshot) expect(sd.changes).toEqual([]);
      }),
      { numRuns: 120 },
    );
  });

  it('is antisymmetric: swapping the versions swaps before and after', () => {
    const m = chainModel();
    fc.assert(
      fc.property(editsArb, (edits) => {
        let other = m.snapshot;
        for (const e of edits) other = m.setIn(other, 'Chain', `A${e.row}`, e.value);
        const forward = semanticDiff(m.store, m.snapshot, other);
        const backward = semanticDiff(m.store, other, m.snapshot);

        expect(backward.changes.map(keyOf).sort()).toEqual(forward.changes.map(keyOf).sort());
        const back = new Map(backward.changes.map((c) => [keyOf(c), c]));
        for (const c of forward.changes) {
          const twin = back.get(keyOf(c))!;
          expect(twin.before).toEqual(c.after);
          expect(twin.after).toEqual(c.before);
          if (c.delta !== null) expect(twin.delta).toBe(-c.delta);
        }
      }),
      { numRuns: 120 },
    );
  });

  it('results are sorted by importance', () => {
    const m = chainModel();
    fc.assert(
      fc.property(editsArb, (edits) => {
        let after = m.snapshot;
        for (const e of edits) after = m.setIn(after, 'Chain', `A${e.row}`, e.value);
        const { changes } = semanticDiff(m.store, m.snapshot, after);
        const numeric = changes.filter((c) => c.kind === 'numeric').map((c) => Math.abs(c.delta!));
        expect([...numeric].sort((a, b) => b - a)).toEqual(numeric);
      }),
      { numRuns: 120 },
    );
  });
});
