import { canonicalize } from '../canonical';
import { diffSnapshots } from '../diff/diff';
import type { WorkbookDiff } from '../diff/types';
import type { ObjectStore } from '../store';
import type { ColId, Hash, RowId, SheetId } from '../types';
import { addrKey, buildDependencyGraph, type CellAddr } from './dependencies';
import { evaluateSnapshot, isCalcError, type CalcValue, type Evaluation } from './evaluate';

export type ValueChangeKind =
  | 'became-error'
  | 'error-changed'
  | 'numeric'
  | 'fixed-error'
  | 'other';

export interface ValueChange {
  sheetId: SheetId;
  rowId: RowId;
  colId: ColId;
  before: CalcValue;
  after: CalcValue;
  kind: ValueChangeKind;
  /** after - before, for numbers. */
  delta: number | null;
  /** delta relative to |before|, as a fraction (0.1 = +10%). `null` when before is 0 or not a number. */
  percent: number | null;
  /** True when the cell itself was edited (value, formula, format or note). */
  edited: boolean;
  /**
   * Formula hops from the nearest edited cell: 0 for edited cells, 1 for cells that use an edited
   * cell directly, and so on. `null` when no edited cell leads here (for example, a total that
   * changed because a row was inserted into its range).
   */
  depth: number | null;
}

export interface SemanticDiff {
  /** Cells present in both versions whose computed value changed, most important first. */
  changes: ValueChange[];
  counts: {
    changed: number;
    edited: number;
    downstream: number;
    becameErrors: number;
    fixedErrors: number;
  };
  /** Cells left out because they depend on NOW(), TODAY() or RAND(), which change on every run. */
  volatileSkipped: number;
  warnings: string[];
}

export interface SemanticDiffOptions {
  /** Reuse a diff that was already computed. */
  diff?: WorkbookDiff;
  /** Reuse evaluations that were already computed. */
  beforeEvaluation?: Evaluation;
  afterEvaluation?: Evaluation;
}

const RELATIVE_TOLERANCE = 1e-12;

function sameValue(a: CalcValue, b: CalcValue): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= RELATIVE_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));
  }
  return canonicalize(a) === canonicalize(b);
}

function classify(before: CalcValue, after: CalcValue): ValueChangeKind {
  const wasError = isCalcError(before);
  const isError = isCalcError(after);
  if (isError && !wasError) return 'became-error';
  if (isError && wasError) return 'error-changed';
  if (wasError) return 'fixed-error';
  if (typeof before === 'number' && typeof after === 'number') return 'numeric';
  return 'other';
}

const KIND_ORDER: Record<ValueChangeKind, number> = {
  'became-error': 0,
  'error-changed': 1,
  numeric: 2,
  'fixed-error': 3,
  other: 4,
};

/**
 * Orders changes by importance: new errors first, then numbers by size of the change (absolute,
 * then relative), then fixed errors and non-numeric changes. Ties go to cells closer to an edit,
 * then to a stable address order.
 */
export function compareValueChanges(a: ValueChange, b: ValueChange): number {
  if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  if (a.kind === 'numeric') {
    const byDelta = Math.abs(b.delta!) - Math.abs(a.delta!);
    if (byDelta !== 0) return byDelta;
    const byPercent = Math.abs(b.percent ?? 0) - Math.abs(a.percent ?? 0);
    if (byPercent !== 0) return byPercent;
  }
  const depthA = a.depth ?? Infinity;
  const depthB = b.depth ?? Infinity;
  if (depthA !== depthB) return depthA < depthB ? -1 : 1;
  const keyA = `${a.sheetId}|${a.rowId}|${a.colId}`;
  const keyB = `${b.sheetId}|${b.rowId}|${b.colId}`;
  return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
}

/**
 * Recalculates both versions and lists the cells whose computed values changed: the edited
 * cells and everything downstream of them.
 */
export function semanticDiff(
  store: ObjectStore,
  before: Hash,
  after: Hash,
  options: SemanticDiffOptions = {},
): SemanticDiff {
  const evalBefore = options.beforeEvaluation ?? evaluateSnapshot(store, before);
  const evalAfter = options.afterEvaluation ?? evaluateSnapshot(store, after);
  const diff = options.diff ?? diffSnapshots(store, before, after);
  const warnings = [...new Set([...evalBefore.warnings, ...evalAfter.warnings])];

  // Cells that were edited, according to the cell diff.
  const edited: CellAddr[] = [];
  for (const sheet of diff.sheets) {
    if (sheet.kind !== 'modified') continue;
    for (const cell of sheet.cells) {
      edited.push({ sheet: sheet.sheetId, row: cell.rowId, col: cell.colId });
    }
  }
  const editedKeys = new Set(edited.map(addrKey));

  const graphBefore = buildDependencyGraph(store, before);
  const graphAfter = buildDependencyGraph(store, after);

  // Distance from the nearest edit, over both versions' graphs (a removed reference only exists
  // in the old one).
  const depths = new Map<string, number>();
  for (const graph of [graphBefore, graphAfter]) {
    for (const [key, { depth }] of graph.dependentsOf(edited)) {
      const known = depths.get(key);
      if (known === undefined || depth < known) depths.set(key, depth);
    }
  }

  // Anything that depends on NOW(), TODAY() or RAND() differs between runs, so it is not a change.
  const volatile = new Set<string>();
  for (const graph of [graphBefore, graphAfter]) {
    const seeds = graph.volatileCells();
    for (const seed of seeds) volatile.add(addrKey(seed));
    for (const key of graph.dependentsOf(seeds).keys()) volatile.add(key);
  }

  const changes: ValueChange[] = [];
  let volatileSkipped = 0;

  for (const layoutAfter of evalAfter.layouts) {
    const layoutBefore = evalBefore.layouts.find((l) => l.id === layoutAfter.id);
    if (!layoutBefore) continue;
    const valuesBefore = evalBefore.values.get(layoutBefore.id)!;
    const valuesAfter = evalAfter.values.get(layoutAfter.id)!;
    const beforeRow = new Map(layoutBefore.rows.map((id, i) => [id, i]));
    const beforeCol = new Map(layoutBefore.cols.map((id, i) => [id, i]));

    // Columns present in both, as [index after, index before].
    const colPairs: Array<[number, number, ColId]> = [];
    layoutAfter.cols.forEach((id, c) => {
      const old = beforeCol.get(id);
      if (old !== undefined) colPairs.push([c, old, id]);
    });

    layoutAfter.rows.forEach((rowId, r) => {
      const oldRow = beforeRow.get(rowId);
      if (oldRow === undefined) return;
      const rowBefore = valuesBefore[oldRow]!;
      const rowAfter = valuesAfter[r]!;
      for (const [c, oldCol, colId] of colPairs) {
        const a = rowBefore[oldCol] ?? null;
        const b = rowAfter[c] ?? null;
        if (sameValue(a, b)) continue;

        const key = `${layoutAfter.id}|${rowId}|${colId}`;
        if (volatile.has(key)) {
          volatileSkipped++;
          continue;
        }
        const isEdited = editedKeys.has(key);
        const kind = classify(a, b);
        const delta = kind === 'numeric' ? (b as number) - (a as number) : null;
        changes.push({
          sheetId: layoutAfter.id,
          rowId,
          colId,
          before: a,
          after: b,
          kind,
          delta,
          percent: delta !== null && a !== 0 ? delta / Math.abs(a as number) : null,
          edited: isEdited,
          depth: isEdited ? 0 : (depths.get(key) ?? null),
        });
      }
    });
  }

  changes.sort(compareValueChanges);
  const editedChanged = changes.filter((c) => c.edited).length;
  return {
    changes,
    counts: {
      changed: changes.length,
      edited: editedChanged,
      downstream: changes.length - editedChanged,
      becameErrors: changes.filter((c) => c.kind === 'became-error').length,
      fixedErrors: changes.filter((c) => c.kind === 'fixed-error').length,
    },
    volatileSkipped,
    warnings,
  };
}
