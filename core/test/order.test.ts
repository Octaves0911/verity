import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { diffAxis, mergeOrder } from '../src/index';

type ListOp =
  | { k: 'ins'; at: number; id: string }
  | { k: 'del'; at: number }
  | { k: 'mov'; from: number; to: number; len: number };

function applyListOps(list: string[], ops: ListOp[]): string[] {
  const out = [...list];
  for (const op of ops) {
    if (op.k === 'ins') {
      if (!out.includes(op.id)) out.splice(op.at % (out.length + 1), 0, op.id);
    } else if (op.k === 'del') {
      if (out.length > 0) out.splice(op.at % out.length, 1);
    } else if (out.length > 0) {
      const len = Math.min(1 + (op.len % 3), out.length);
      const from = op.from % (out.length - len + 1);
      const block = out.splice(from, len);
      out.splice(op.to % (out.length + 1), 0, ...block);
    }
  }
  return out;
}

/** Inserted IDs are tagged by side so the two sides never invent the same ID by accident. */
const opsArb = (tag: string): fc.Arbitrary<ListOp[]> =>
  fc.array(
    fc.oneof(
      fc.record({
        k: fc.constant('ins' as const),
        at: fc.nat(50),
        id: fc.nat(30).map((n) => `${tag}${n}`),
      }),
      fc.record({ k: fc.constant('del' as const), at: fc.nat(50) }),
      fc.record({
        k: fc.constant('mov' as const),
        from: fc.nat(50),
        to: fc.nat(50),
        len: fc.nat(5),
      }),
    ),
    { maxLength: 8 },
  );

const baseArb = fc
  .integer({ min: 0, max: 12 })
  .map((n) => Array.from({ length: n }, (_, i) => `b${i}`));

const merge = (base: string[], ours: string[], theirs: string[]) => {
  const removed = new Set([
    ...base.filter((id) => !ours.includes(id)),
    ...base.filter((id) => !theirs.includes(id)),
  ]);
  return mergeOrder({ base, ours, theirs, removed });
};

describe('mergeOrder', () => {
  it('merges independent inserts and keeps untouched order', () => {
    const base = ['a', 'b', 'c', 'd'];
    const { order, moveConflicts } = merge(
      base,
      ['a', 'x', 'b', 'c', 'd'],
      ['a', 'b', 'c', 'y', 'd'],
    );
    expect(order).toEqual(['a', 'x', 'b', 'c', 'y', 'd']);
    expect(moveConflicts).toEqual([]);
  });

  it('applies deletions from both sides', () => {
    expect(merge(['a', 'b', 'c', 'd'], ['a', 'c', 'd'], ['a', 'b', 'c']).order).toEqual(['a', 'c']);
  });

  it('puts inserts at the same spot in ID order, whichever side made them', () => {
    const base = ['a', 'b'];
    const one = merge(base, ['a', 'q', 'b'], ['a', 'p', 'b']);
    const two = merge(base, ['a', 'p', 'b'], ['a', 'q', 'b']);
    expect(one.order).toEqual(['a', 'p', 'q', 'b']);
    expect(two.order).toEqual(one.order);
  });

  it('keeps a move made by one side while the other side inserts elsewhere', () => {
    const base = ['a', 'b', 'c', 'd'];
    const { order, moveConflicts } = merge(base, ['d', 'a', 'b', 'c'], ['a', 'b', 'x', 'c', 'd']);
    expect(order).toEqual(['d', 'a', 'b', 'x', 'c']);
    expect(moveConflicts).toEqual([]);
  });

  it('reports a row that both sides moved to different places, and honors the preference', () => {
    const base = ['a', 'b', 'c', 'd'];
    const ours = ['b', 'c', 'd', 'a'];
    const theirs = ['b', 'a', 'c', 'd'];
    const first = mergeOrder({ base, ours, theirs, removed: new Set() });
    expect(first.moveConflicts).toEqual(['a']);
    expect(first.order).toEqual(ours);
    const second = mergeOrder({
      base,
      ours,
      theirs,
      removed: new Set(),
      preferTheirs: new Set(['a']),
    });
    expect(second.order).toEqual(theirs);
  });

  it('does not report a conflict when both sides made the same move', () => {
    const base = ['a', 'b', 'c'];
    const moved = ['c', 'a', 'b'];
    const result = merge(base, moved, moved);
    expect(result.order).toEqual(moved);
    expect(result.moveConflicts).toEqual([]);
  });

  it('places an item after a deleted neighbor by skipping the deleted one', () => {
    const base = ['a', 'b', 'c'];
    // Ours inserts x after b; theirs deletes b.
    expect(merge(base, ['a', 'b', 'x', 'c'], ['a', 'c']).order).toEqual(['a', 'x', 'c']);
  });

  it('when one side did nothing, the result is exactly the other side', () => {
    fc.assert(
      fc.property(baseArb, opsArb('o'), (base, ops) => {
        const changed = applyListOps(base, ops);
        expect(merge(base, changed, base).order).toEqual(changed);
        expect(merge(base, base, changed).order).toEqual(changed);
      }),
      { numRuns: 500 },
    );
  });

  it('contains each surviving ID exactly once, and nothing that was removed', () => {
    fc.assert(
      fc.property(baseArb, opsArb('o'), opsArb('t'), (base, a, b) => {
        const ours = applyListOps(base, a);
        const theirs = applyListOps(base, b);
        const { order } = merge(base, ours, theirs);
        expect(new Set(order).size).toBe(order.length);
        const expected = new Set([
          ...ours.filter((id) => !base.includes(id) || theirs.includes(id)),
          ...theirs.filter((id) => !base.includes(id) || ours.includes(id)),
        ]);
        expect(new Set(order)).toEqual(expected);
      }),
      { numRuns: 500 },
    );
  });

  it('does not depend on which side is "ours" when there are no move conflicts', () => {
    fc.assert(
      fc.property(baseArb, opsArb('o'), opsArb('t'), (base, a, b) => {
        const ours = applyListOps(base, a);
        const theirs = applyListOps(base, b);
        const forward = merge(base, ours, theirs);
        const backward = merge(base, theirs, ours);
        expect(forward.moveConflicts).toEqual(backward.moveConflicts);
        if (forward.moveConflicts.length === 0) expect(backward.order).toEqual(forward.order);
      }),
      { numRuns: 500 },
    );
  });

  it('untouched IDs keep their base order', () => {
    fc.assert(
      fc.property(baseArb, opsArb('o'), opsArb('t'), (base, a, b) => {
        const ours = applyListOps(base, a);
        const theirs = applyListOps(base, b);
        const { order } = merge(base, ours, theirs);
        const movedAny = new Set([
          ...(diffAxis(base, ours)?.moved ?? []),
          ...(diffAxis(base, theirs)?.moved ?? []),
        ]);
        const stable = base.filter((id) => order.includes(id) && !movedAny.has(id));
        expect(order.filter((id) => stable.includes(id))).toEqual(stable);
      }),
      { numRuns: 500 },
    );
  });
});
