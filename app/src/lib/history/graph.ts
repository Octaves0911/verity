/**
 * Lane layout for a version history, in the style of `git log --graph`.
 *
 * Input: versions newest first, with every version listed before its parents. Each version gets a
 * lane (column). Each link from a version to a parent becomes a path through the rows between
 * them: it leaves the child in the child's lane, travels down the lane that waits for that parent,
 * and joins the parent in the parent's lane.
 */

export interface GraphInput {
  hash: string;
  parents: string[];
}

export interface GraphNode {
  hash: string;
  row: number;
  lane: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  /** Row of the child and of the parent (the parent may be missing: then the edge runs to the end). */
  fromRow: number;
  toRow: number;
  /** The lane at each row from `fromRow` to `toRow`, inclusive. */
  lanes: number[];
  /** True for a merge's second (or later) parent. */
  merge: boolean;
}

export interface GraphLayout {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Number of lanes used at the widest point. */
  width: number;
}

/**
 * `primary` is the tip of the main scenario: its line keeps the first lane, so the trunk always
 * runs down the left even when another scenario has the newest version.
 */
export function layoutGraph(items: GraphInput[], primary?: string): GraphLayout {
  /** lanes[i] is the hash that lane i is waiting for, or null when the lane is free. */
  const lanes: Array<string | null> =
    primary !== undefined && items.some((i) => i.hash === primary) ? [primary] : [];
  const nodes: GraphNode[] = [];
  // Edges still travelling down, keyed by the lane they travel in.
  const pending: Array<{
    from: string;
    to: string;
    fromRow: number;
    fromLane: number;
    lane: number;
    merge: boolean;
  }> = [];
  const edges: GraphEdge[] = [];
  let width = 0;

  const freeLane = () => {
    const index = lanes.indexOf(null);
    if (index >= 0) return index;
    lanes.push(null);
    return lanes.length - 1;
  };

  items.forEach((item, row) => {
    // The version goes in the first lane waiting for it, or a new lane if none is (a tip).
    let lane = lanes.indexOf(item.hash);
    if (lane < 0) lane = freeLane();
    nodes.push({ hash: item.hash, row, lane });

    // Every line waiting for this version ends here; those lanes are free again.
    for (let i = 0; i < lanes.length; i++) if (lanes[i] === item.hash) lanes[i] = null;
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i]!;
      if (p.to !== item.hash) continue;
      pending.splice(i, 1);
      const path = [p.fromLane];
      for (let r = p.fromRow + 1; r < row; r++) path.push(p.lane);
      path.push(lane);
      edges.push({
        from: p.from,
        to: p.to,
        fromRow: p.fromRow,
        toRow: row,
        lanes: path,
        merge: p.merge,
      });
    }

    // The first parent continues in this lane; others join a lane already waiting for them, or a new one.
    item.parents.forEach((parent, index) => {
      let target: number;
      if (index === 0) {
        target = lane;
      } else {
        const waiting = lanes.indexOf(parent);
        target = waiting >= 0 ? waiting : freeLane();
      }
      lanes[target] = parent;
      pending.push({
        from: item.hash,
        to: parent,
        fromRow: row,
        fromLane: lane,
        lane: target,
        merge: index > 0,
      });
    });

    width = Math.max(width, lane + 1, lanes.length);
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();
  });

  // Links to parents that are not in the list (filtered out) run to the bottom.
  for (const p of pending) {
    const end = items.length;
    const path = [p.fromLane];
    for (let r = p.fromRow + 1; r <= end; r++) path.push(p.lane);
    edges.push({
      from: p.from,
      to: p.to,
      fromRow: p.fromRow,
      toRow: end,
      lanes: path,
      merge: p.merge,
    });
  }
  return { nodes, edges, width: Math.max(width, 1) };
}

/** All versions reachable from `tip` by following parents. */
export function reachable(items: GraphInput[], tip: string): Set<string> {
  const parents = new Map(items.map((i) => [i.hash, i.parents]));
  const seen = new Set<string>();
  const stack = [tip];
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash) || !parents.has(hash)) continue;
    seen.add(hash);
    stack.push(...parents.get(hash)!);
  }
  return seen;
}

/** SVG path for an edge, given the x of each lane and the y of each row's centre. */
export function edgePath(
  edge: GraphEdge,
  x: (lane: number) => number,
  y: (row: number) => number,
): string {
  let d = `M ${x(edge.lanes[0]!)} ${y(edge.fromRow)}`;
  for (let i = 1; i < edge.lanes.length; i++) {
    const r0 = edge.fromRow + i - 1;
    const r1 = edge.fromRow + i;
    const x0 = x(edge.lanes[i - 1]!);
    const x1 = x(edge.lanes[i]!);
    if (x0 === x1) d += ` L ${x1} ${y(r1)}`;
    else {
      const mid = (y(r0) + y(r1)) / 2;
      d += ` C ${x0} ${mid}, ${x1} ${mid}, ${x1} ${y(r1)}`;
    }
  }
  return d;
}
