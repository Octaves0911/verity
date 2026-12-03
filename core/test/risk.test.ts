import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assessChange, deleteRows, setCell, type RiskFlag } from '../src/index';
import { Model } from './calc-helpers';

function runway() {
  return new Model([
    {
      name: 'Plan',
      rows: 20,
      cols: 4,
      cells: {
        A1: 10,
        A2: 20,
        A3: 30,
        A4: 40,
        B1: '=SUM(A1:A4)',
        C1: 100,
        C2: '=C1-B1',
        D1: '=A1*2',
      },
    },
  ]);
}

const rules = (flags: RiskFlag[]) => flags.map((f) => f.rule);
const flagAt = (m: Model, flags: RiskFlag[], address: string) => {
  const a = m.addr('Plan', address);
  return flags.filter((f) => f.rowId === a.row && f.colId === a.col).map((f) => f.rule);
};

describe('detectRisks', () => {
  it('finds nothing when nothing changed, or for an ordinary input change', () => {
    const m = runway();
    expect(assessChange(m.store, m.snapshot, m.snapshot).risks).toEqual([]);
    expect(assessChange(m.store, m.snapshot, m.with('Plan', { A1: 11 })).risks).toEqual([]);
  });

  it('flags a formula replaced by a typed-in value', () => {
    const m = runway();
    const { risks } = assessChange(m.store, m.snapshot, m.with('Plan', { B1: 100 }));
    expect(flagAt(m, risks, 'B1')).toEqual(['formula-overwritten']);
    expect(risks[0]).toMatchObject({
      severity: 'warning',
      message: expect.stringContaining('no longer updates'),
    });
    // Clearing a formula cell is a deletion, not a hard-coded value.
    expect(
      rules(assessChange(m.store, m.snapshot, m.with('Plan', { D1: null })).risks),
    ).not.toContain('formula-overwritten');
  });

  it('flags a range that got smaller', () => {
    const m = runway();
    const { risks } = assessChange(m.store, m.snapshot, m.with('Plan', { B1: '=SUM(A1:A3)' }));
    expect(flagAt(m, risks, 'B1')).toEqual(['range-shrunk']);
    expect(risks.find((r) => r.rule === 'range-shrunk')!.message).toContain('3 cells instead of 4');
    expect(
      rules(assessChange(m.store, m.snapshot, m.with('Plan', { B1: '=SUM(A1:A5)' })).risks),
    ).not.toContain('range-shrunk');
  });

  it('flags a new error and a circular reference', () => {
    const m = runway();
    expect(
      flagAt(m, assessChange(m.store, m.snapshot, m.with('Plan', { D1: '=A1/0' })).risks, 'D1'),
    ).toEqual(['new-error']);
    const cycle = assessChange(m.store, m.snapshot, m.with('Plan', { A1: '=B1' })).risks;
    expect(rules(cycle)).toContain('circular-reference');
  });

  it('flags a formula edited to point at a deleted row', () => {
    const m = runway();
    const sheet = m.sheet('Plan');
    const deleted = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[9]!]);
    const a = m.addr('Plan', 'D2');
    const ref = { t: 'ref', row: sheet.rows[9]!, col: sheet.cols[0]! };
    const after = setCell(m.store, deleted, sheet.id, a.row, a.col, { value: null, formula: ref });
    expect(flagAt(m, assessChange(m.store, m.snapshot, after).risks, 'D2')).toContain(
      'formula-broken',
    );
  });

  it('flags a calculated number that changed sign, or moved a lot', () => {
    const m = runway();
    const { risks } = assessChange(m.store, m.snapshot, m.with('Plan', { A4: 140 }));
    // The total doubles (100 -> 200), but it feeds C2, so it is a step in between: no note.
    expect(flagAt(m, risks, 'B1')).toEqual([]);
    // Cash 120 - total 100 = 20; after the edit 120 - 200 = -80: positive to negative.
    const base = m.with('Plan', { C1: 120 });
    const flip = assessChange(m.store, base, m.with('Plan', { A4: 140 }, base)).risks;
    expect(flagAt(m, flip, 'C2')).toEqual(['sign-flip']);
    expect(flip.find((f) => f.rule === 'sign-flip')).toMatchObject({
      severity: 'warning',
      message: expect.stringContaining('positive to negative'),
    });
    // The way back up is a note, not a warning.
    const back = assessChange(m.store, m.with('Plan', { A4: 140 }, base), base).risks;
    expect(back.find((f) => f.rule === 'sign-flip')).toMatchObject({
      severity: 'info',
      message: expect.stringContaining('negative to positive'),
    });
    // Edited cells themselves are not flagged for size.
    expect(flagAt(m, risks, 'A4')).toEqual([]);
  });

  it('raises "large change" notes only for final results, not every step in between', () => {
    const m = new Model([
      { name: 'Plan', rows: 5, cols: 3, cells: { A1: 10, B1: '=A1*2', C1: '=B1+1' } },
    ]);
    const { risks } = assessChange(m.store, m.snapshot, m.with('Plan', { A1: 100 }));
    expect(risks.map((r) => [r.rule, m.key('Plan', 'C1') === `${r.rowId}:${r.colId}`])).toEqual([
      ['large-change', true],
    ]);
  });

  it('orders warnings first and honors the limit', () => {
    const m = runway();
    const { risks } = assessChange(
      m.store,
      m.snapshot,
      m.with('Plan', { A4: 140, B1: '=SUM(A1:A3)*2', D1: 5 }),
    );
    const severities = risks.map((r) => r.severity);
    expect([...severities].sort()).toEqual(severities.slice().sort());
    expect(
      severities.indexOf('info') === -1 ||
        severities.lastIndexOf('warning') < severities.indexOf('info'),
    ).toBe(true);
    expect(
      assessChange(m.store, m.snapshot, m.with('Plan', { A4: 140, D1: 5 }), { limit: 1 }).risks,
    ).toHaveLength(1);
  });

  it('is deterministic, and every flag points at a cell that changed', () => {
    const m = runway();
    const editArb = fc.record({
      cell: fc.constantFrom('A1', 'A2', 'A3', 'A4', 'B1', 'C1', 'C2', 'D1'),
      content: fc.oneof(
        fc.integer({ min: -500, max: 500 }),
        fc.constantFrom('=SUM(A1:A2)', '=SUM(A1:A4)', '=A1/0', '=C1*-1', '=B1+1', 'text', null),
      ),
    });
    fc.assert(
      fc.property(fc.array(editArb, { maxLength: 5 }), (edits) => {
        let after = m.snapshot;
        for (const e of edits) after = m.setIn(after, 'Plan', e.cell, e.content);
        const first = assessChange(m.store, m.snapshot, after);
        const second = assessChange(m.store, m.snapshot, after);
        expect(second.risks).toEqual(first.risks);
        const changed = new Set<string>();
        for (const s of first.diff.sheets)
          if (s.kind === 'modified') for (const c of s.cells) changed.add(`${c.rowId}:${c.colId}`);
        for (const c of first.semantic.changes) changed.add(`${c.rowId}:${c.colId}`);
        for (const flag of first.risks)
          expect(changed.has(`${flag.rowId}:${flag.colId}`)).toBe(true);
        expect(new Set(first.risks.map((r) => r.id)).size).toBe(first.risks.length);
      }),
      { numRuns: 60 },
    );
  });
});
