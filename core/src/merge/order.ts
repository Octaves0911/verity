import { diffAxis } from '../diff/axis';

export interface OrderMergeInput {
  base: readonly string[];
  ours: readonly string[];
  theirs: readonly string[];
  /** IDs that must not appear in the result (deleted on either side and not kept). */
  removed: Set<string>;
  /** IDs moved by both sides to different places, for which the "theirs" position wins. */
  preferTheirs?: Set<string>;
}

export interface OrderMergeResult {
  order: string[];
  /** IDs that both sides moved to different places. */
  moveConflicts: string[];
}

/**
 * Three-way merge of two orderings of unique IDs (rows, columns or sheets).
 *
 * Everything that neither side inserted or moved keeps its base order. An inserted or moved ID
 * is placed right after the ID that precedes it in the side that put it there. When both sides
 * place IDs after the same anchor, they are ordered by ID, so the result does not depend on
 * which side is "ours".
 */
export function mergeOrder(input: OrderMergeInput): OrderMergeResult {
  const { base, ours, theirs, removed } = input;
  const preferTheirs = input.preferTheirs ?? new Set<string>();
  const baseSet = new Set(base);

  const present = new Set<string>();
  for (const list of [base, ours, theirs]) {
    for (const id of list) if (!removed.has(id)) present.add(id);
  }

  const movedOurs = new Set(diffAxis(base, ours)?.moved ?? []);
  const movedTheirs = new Set(diffAxis(base, theirs)?.moved ?? []);
  const changedOurs = new Set([...ours.filter((id) => !baseSet.has(id)), ...movedOurs]);
  const changedTheirs = new Set([...theirs.filter((id) => !baseSet.has(id)), ...movedTheirs]);

  const positionOurs = new Map(ours.map((id, i) => [id, i]));
  const positionTheirs = new Map(theirs.map((id, i) => [id, i]));
  const predecessor = (
    list: readonly string[],
    positions: Map<string, number>,
    id: string,
    also?: Set<string>,
  ): string | null => {
    for (let i = positions.get(id)! - 1; i >= 0; i--) {
      const candidate = list[i]!;
      if (present.has(candidate) && (also === undefined || also.has(candidate))) return candidate;
    }
    return null;
  };
  const inOurs = new Set(ours);
  const inTheirs = new Set(theirs);

  const moveConflicts: string[] = [];
  const anchored = new Map<string | null, string[]>();
  const pending: string[] = [];

  for (const id of present) {
    const byOurs = changedOurs.has(id);
    const byTheirs = changedTheirs.has(id);
    if (!byOurs && !byTheirs) continue;
    pending.push(id);

    const ourAnchor = byOurs ? predecessor(ours, positionOurs, id) : null;
    const theirAnchor = byTheirs ? predecessor(theirs, positionTheirs, id) : null;
    let anchor: string | null;
    if (byOurs && byTheirs) {
      // Compare the two placements using only IDs that both sides have, since a side cannot have
      // an opinion about an ID it does not contain (a neighbor the other side inserted or deleted).
      const sharedOurs = predecessor(ours, positionOurs, id, inTheirs);
      const sharedTheirs = predecessor(theirs, positionTheirs, id, inOurs);
      if (sharedOurs === sharedTheirs) {
        anchor = sharedOurs;
      } else if (baseSet.has(id)) {
        moveConflicts.push(id);
        anchor = preferTheirs.has(id) ? theirAnchor : ourAnchor;
      } else {
        // Both sides created the same ID in different places: smaller anchor wins, on either side.
        anchor = (ourAnchor ?? '') <= (theirAnchor ?? '') ? ourAnchor : theirAnchor;
      }
    } else {
      anchor = byOurs ? ourAnchor : theirAnchor;
    }
    const list = anchored.get(anchor);
    if (list) list.push(id);
    else anchored.set(anchor, [id]);
  }
  for (const list of anchored.values()) list.sort();

  const skeleton = base.filter(
    (id) => present.has(id) && !changedOurs.has(id) && !changedTheirs.has(id),
  );

  const order: string[] = [];
  const emitted = new Set<string>();
  // Emits everything anchored after `anchor`, and what is anchored after those, depth first.
  const emitAfter = (anchor: string | null) => {
    const stack = [...(anchored.get(anchor) ?? [])].reverse();
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (emitted.has(id)) continue;
      emitted.add(id);
      order.push(id);
      const children = anchored.get(id);
      if (children) for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
    }
  };

  emitAfter(null);
  for (const id of skeleton) {
    order.push(id);
    emitAfter(id);
  }
  // Two sides can anchor IDs on each other (a cycle). Such IDs are appended in ID order.
  for (const id of pending.sort()) {
    if (!emitted.has(id)) {
      emitted.add(id);
      order.push(id);
      emitAfter(id);
    }
  }

  return { order, moveConflicts: moveConflicts.sort() };
}
