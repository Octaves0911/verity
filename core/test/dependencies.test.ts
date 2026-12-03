import { describe, expect, it } from 'vitest';
import { addrKey, buildDependencyGraph, setNamedRange, type CellAddr } from '../src/index';
import { Model } from './calc-helpers';

const keys = (cells: CellAddr[]) => cells.map(addrKey).sort();

describe('DependencyGraph', () => {
  const m = new Model([
    {
      name: 'S',
      rows: 8,
      cols: 4,
      cells: {
        A1: 10,
        A2: 20,
        A3: 30,
        B1: '=A1*2',
        B2: '=B1+A2',
        B3: '=SUM(A1:A3)',
        C1: '=B2+B3',
        D1: '=NOW()',
        D2: '=D1+1',
      },
    },
    { name: 'T', rows: 3, cols: 3, cells: { A1: '=S!A1+1' } },
  ]);
  const graph = buildDependencyGraph(m.store, m.snapshot);
  const at = (address: string, sheet = 'S') => m.addr(sheet, address);

  it('finds direct precedents, keeping ranges as ranges', () => {
    expect(graph.directPrecedents(at('B2')).map((r) => r.kind)).toEqual(['cell', 'cell']);
    expect(graph.directPrecedents(at('B3'))).toEqual([
      {
        kind: 'range',
        sheet: at('A1').sheet,
        from: { row: at('A1').row, col: at('A1').col },
        to: { row: at('A3').row, col: at('A3').col },
      },
    ]);
    expect(graph.directPrecedents(at('A1'))).toEqual([]);
  });

  it('finds direct dependents, including through ranges and across sheets', () => {
    expect(keys(graph.directDependents(at('A1')))).toEqual(
      keys([at('B1'), at('B3'), at('A1', 'T')]),
    );
    // A2 is only inside the SUM range and used by B2.
    expect(keys(graph.directDependents(at('A2')))).toEqual(keys([at('B2'), at('B3')]));
    expect(graph.directDependents(at('C1'))).toEqual([]);
  });

  it('walks dependents transitively with shortest depth', () => {
    const reached = graph.dependentsOf([at('A1')]);
    const depthOf = (a: CellAddr) => reached.get(addrKey(a))?.depth;
    expect(depthOf(at('B1'))).toBe(1);
    expect(depthOf(at('B3'))).toBe(1);
    expect(depthOf(at('B2'))).toBe(2);
    expect(depthOf(at('C1'))).toBe(2); // via B3 (1) -> C1, shorter than via B1 -> B2 -> C1
    expect(depthOf(at('A1', 'T'))).toBe(1);
    expect(reached.has(addrKey(at('A3')))).toBe(false);
    expect(graph.dependentsOf([at('A1')], 1).size).toBe(3);
  });

  it('walks precedents transitively and expands ranges', () => {
    const reached = graph.precedentsOf(at('C1'));
    expect([...reached.values()].map((r) => addrKey(r.addr)).sort()).toEqual(
      keys([at('B1'), at('B2'), at('B3'), at('A1'), at('A2'), at('A3')]),
    );
    expect(graph.precedentsOf(at('C1'), { maxDepth: 1 }).size).toBe(2);
    expect(graph.precedentsOf(at('C1'), { limit: 3 }).size).toBe(3);
  });

  it('knows formula and volatile cells', () => {
    expect(graph.isFormulaCell(at('B1'))).toBe(true);
    expect(graph.isFormulaCell(at('A1'))).toBe(false);
    expect(keys(graph.volatileCells())).toEqual(keys([at('D1')]));
  });

  it('terminates on circular references', () => {
    const cyc = new Model([{ name: 'S', rows: 3, cols: 3, cells: { A1: '=B1', B1: '=A1' } }]);
    const g = buildDependencyGraph(cyc.store, cyc.snapshot);
    const a1 = cyc.addr('S', 'A1');
    expect(g.dependentsOf([a1]).size).toBe(1);
    expect(g.precedentsOf(a1).size).toBe(1);
  });

  it('treats whole columns and rows as dependencies', () => {
    const m = new Model([
      {
        name: 'S',
        rows: 5,
        cols: 4,
        cells: { A1: 1, A4: 2, B2: 3, D1: '=SUM(A:A)', D2: '=SUM(2:2)' },
      },
    ]);
    const g = buildDependencyGraph(m.store, m.snapshot);
    expect(keys(g.directDependents(m.addr('S', 'A4')))).toEqual(keys([m.addr('S', 'D1')]));
    expect(keys(g.directDependents(m.addr('S', 'B2')))).toEqual(keys([m.addr('S', 'D2')]));
    expect(g.precedentsOf(m.addr('S', 'D1')).size).toBe(5);
  });

  it('treats named ranges as dependencies', () => {
    const named = new Model([
      { name: 'S', rows: 5, cols: 3, cells: { A1: 1, A2: 2, B1: '=SUM(prices)' } },
    ]);
    const sheet = named.sheet('S');
    const snap = setNamedRange(named.store, named.snapshot, 'prices', {
      kind: 'range',
      sheet: sheet.id,
      from: { row: sheet.rows[0]!, col: sheet.cols[0]! },
      to: { row: sheet.rows[1]!, col: sheet.cols[0]! },
    });
    const g = buildDependencyGraph(named.store, snap);
    expect(keys(g.directDependents(named.addr('S', 'A2')))).toEqual(keys([named.addr('S', 'B1')]));
  });
});
