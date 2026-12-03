import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { edgePath, layoutGraph, reachable, type GraphInput } from '../src/lib/history/graph';

const laneOf = (layout: ReturnType<typeof layoutGraph>, hash: string) =>
  layout.nodes.find((n) => n.hash === hash)!.lane;

describe('layoutGraph', () => {
  it('puts a straight history in one lane', () => {
    const layout = layoutGraph([
      { hash: 'c', parents: ['b'] },
      { hash: 'b', parents: ['a'] },
      { hash: 'a', parents: [] },
    ]);
    expect(layout.nodes.map((n) => n.lane)).toEqual([0, 0, 0]);
    expect(layout.width).toBe(1);
    expect(layout.edges.map((e) => [e.from, e.to, e.lanes])).toEqual([
      ['c', 'b', [0, 0]],
      ['b', 'a', [0, 0]],
    ]);
  });

  it('gives a scenario its own lane, joining where it branched off', () => {
    // main: m2 -> m1 -> root; scenario: s1 -> m1
    const layout = layoutGraph([
      { hash: 'm2', parents: ['m1'] },
      { hash: 's1', parents: ['m1'] },
      { hash: 'm1', parents: ['root'] },
      { hash: 'root', parents: [] },
    ]);
    expect(laneOf(layout, 'm2')).toBe(0);
    expect(laneOf(layout, 's1')).toBe(1);
    expect(laneOf(layout, 'm1')).toBe(0);
    expect(layout.edges.find((e) => e.from === 's1')!.lanes).toEqual([1, 0]);
    expect(layout.edges.find((e) => e.from === 'm2')!.lanes).toEqual([0, 0, 0]);
    expect(layout.width).toBe(2);
  });

  it('keeps the main scenario in the first lane even when another scenario is newer', () => {
    const items = [
      { hash: 'lean', parents: ['m2'] },
      { hash: 'm2', parents: ['m1'] },
      { hash: 'm1', parents: [] },
    ];
    expect(layoutGraph(items).nodes.map((n) => n.lane)).toEqual([0, 0, 0]);
    const other = [
      { hash: 's1', parents: ['m1'] },
      { hash: 'm2', parents: ['m1'] },
      { hash: 'm1', parents: [] },
    ];
    expect(layoutGraph(other).nodes.map((n) => n.lane)).toEqual([0, 1, 0]);
    expect(layoutGraph(other, 'm2').nodes.map((n) => n.lane)).toEqual([1, 0, 0]);
    // A primary that is not in the list changes nothing.
    expect(layoutGraph(other, 'gone').nodes.map((n) => n.lane)).toEqual([0, 1, 0]);
  });

  it('draws a merge with a second line to the merged scenario', () => {
    const layout = layoutGraph([
      { hash: 'merge', parents: ['m1', 's1'] },
      { hash: 's1', parents: ['base'] },
      { hash: 'm1', parents: ['base'] },
      { hash: 'base', parents: [] },
    ]);
    const second = layout.edges.find((e) => e.from === 'merge' && e.to === 's1')!;
    expect(second.merge).toBe(true);
    expect(second.lanes).toEqual([0, 1]);
    expect(laneOf(layout, 's1')).toBe(1);
    expect(laneOf(layout, 'm1')).toBe(0);
    expect(layout.width).toBe(2);
  });

  it('draws 20 versions on two scenarios with a merge in two lanes', () => {
    const items: GraphInput[] = [];
    // Newest first: merge, then 9 more on main interleaved with 9 on the scenario, then the base.
    items.push({ hash: 'merge', parents: ['m9', 's9'] });
    for (let i = 9; i >= 1; i--) {
      items.push({ hash: `m${i}`, parents: [i === 1 ? 'base' : `m${i - 1}`] });
      items.push({ hash: `s${i}`, parents: [i === 1 ? 'base' : `s${i - 1}`] });
    }
    items.push({ hash: 'base', parents: [] });
    expect(items).toHaveLength(20);
    const layout = layoutGraph(items);
    expect(layout.width).toBe(2);
    expect(
      new Set(items.filter((i) => i.hash.startsWith('m')).map((i) => laneOf(layout, i.hash))),
    ).toEqual(new Set([0]));
    expect(
      new Set(items.filter((i) => i.hash.startsWith('s')).map((i) => laneOf(layout, i.hash))),
    ).toEqual(new Set([1]));
  });

  it('runs links to versions that are not listed to the bottom', () => {
    const layout = layoutGraph([{ hash: 'b', parents: ['missing'] }]);
    expect(layout.edges).toEqual([
      { from: 'b', to: 'missing', fromRow: 0, toRow: 1, lanes: [0, 0], merge: false },
    ]);
  });

  /** Random histories: each version picks 1-2 parents among older versions (or none). */
  const historyArb = fc.integer({ min: 1, max: 30 }).chain((n) =>
    fc
      .array(fc.tuple(fc.nat(), fc.nat(), fc.integer({ min: 0, max: 9 })), {
        minLength: n,
        maxLength: n,
      })
      .map((picks) => {
        // Index 0 is the oldest; we build parents among smaller indexes, then list newest first.
        const items: GraphInput[] = picks.map(([a, b, kind], i) => {
          if (i === 0 || kind === 0) return { hash: `v${i}`, parents: [] };
          const p1 = `v${a % i}`;
          const p2 = `v${b % i}`;
          return { hash: `v${i}`, parents: kind < 3 && p1 !== p2 ? [p1, p2] : [p1] };
        });
        return items.reverse();
      }),
  );

  it('every link starts at its child and ends at its parent, row by row', () => {
    fc.assert(
      fc.property(historyArb, fc.nat(), (items, pick) => {
        const layout = layoutGraph(items, pick % 2 ? items[pick % items.length]!.hash : undefined);
        expect(layout.nodes.map((n) => n.row)).toEqual(items.map((_, i) => i));
        const linkCount = items.reduce((n, i) => n + i.parents.length, 0);
        expect(layout.edges).toHaveLength(linkCount);
        for (const edge of layout.edges) {
          expect(edge.lanes).toHaveLength(edge.toRow - edge.fromRow + 1);
          expect(edge.lanes[0]).toBe(laneOf(layout, edge.from));
          expect(edge.lanes.at(-1)).toBe(laneOf(layout, edge.to));
          expect(edge.lanes.every((l) => l >= 0 && l < layout.width)).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('a line never passes through a version it does not connect to', () => {
    fc.assert(
      fc.property(historyArb, fc.nat(), (items, pick) => {
        // With or without a main scenario pinned to the first lane.
        const layout = layoutGraph(items, pick % 2 ? items[pick % items.length]!.hash : undefined);
        const at = new Map(layout.nodes.map((n) => [`${n.row}:${n.lane}`, n.hash]));
        for (const edge of layout.edges) {
          for (let i = 1; i < edge.lanes.length - 1; i++) {
            const hit = at.get(`${edge.fromRow + i}:${edge.lanes[i]}`);
            expect(hit, `${edge.from}->${edge.to} crosses ${hit}`).toBeUndefined();
          }
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe('helpers', () => {
  it('finds the versions reachable from a scenario tip', () => {
    const items = [
      { hash: 'm2', parents: ['m1'] },
      { hash: 's1', parents: ['m1'] },
      { hash: 'm1', parents: [] },
    ];
    expect(reachable(items, 's1')).toEqual(new Set(['s1', 'm1']));
  });

  it('draws straight lines in a lane and curves between lanes', () => {
    const x = (lane: number) => 10 + lane * 10;
    const y = (row: number) => row * 20;
    expect(
      edgePath({ from: 'a', to: 'b', fromRow: 0, toRow: 2, lanes: [0, 0, 0], merge: false }, x, y),
    ).toBe('M 10 0 L 10 20 L 10 40');
    expect(
      edgePath({ from: 'a', to: 'b', fromRow: 0, toRow: 1, lanes: [1, 0], merge: false }, x, y),
    ).toBe('M 20 0 C 20 10, 10 10, 10 20');
  });
});
