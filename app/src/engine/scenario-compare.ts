import {
  buildDependencyGraph,
  evaluateSnapshot,
  formatValue,
  getCellHash,
  getCommit,
  getSnapshot,
  getTyped,
  isCalcError,
  loadSheet,
  requireInitialized,
  type Evaluation,
  type Hash,
  type Repo,
} from '@verity/core';

/** A cell to compare, by its position in what is on screen now. */
export interface OutputPick {
  sheetId: string;
  row: number;
  col: number;
}

export interface ScenarioOutput {
  sheetId: string;
  sheetName: string;
  /** Address on screen now. */
  address: string;
  /** A readable name, from the row's text label or the column heading. */
  label: string;
  /** One per scenario, in the order asked. `number` is null for text, errors and blanks. */
  values: Array<{ display: string; number: number | null }>;
}

export interface ScenarioComparison {
  scenarios: Array<{ name: string; unsaved: boolean }>;
  outputs: ScenarioOutput[];
  /** True when the outputs were picked automatically (key results). */
  suggested: boolean;
}

const MAX_SUGGESTED = 8;

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * Values of chosen cells in several scenarios side by side. Cells are tracked by their row and
 * column IDs, so a cell is found in every scenario even if rows were inserted in some of them.
 * The current scenario uses what is on screen (including unsaved changes).
 */
export function compareScenarios(
  repo: Repo,
  names: string[],
  picks: OutputPick[] | undefined,
): ScenarioComparison {
  const { head, working } = requireInitialized(repo);
  const current = head.kind === 'branch' ? head.name : null;
  const unique = [...new Set(names)];
  if (unique.length < 2 || unique.length > 4) throw new Error('Choose between 2 and 4 scenarios');
  const snapshots: Hash[] = unique.map((name) => {
    if (name === current) return working;
    const tip = repo.refs.branches[name];
    if (tip === undefined) throw new Error(`Scenario not found: ${name}`);
    return getCommit(repo.store, tip).snapshot;
  });

  const screen = getSnapshot(repo.store, working);
  const sheets = new Map(
    screen.sheetOrder.map((id) => [id, loadSheet(repo.store, screen.sheets[id]!)]),
  );

  // Which cells: the ones asked for, or the key results on screen.
  let targets: Array<{ sheetId: string; rowId: string; colId: string }> = [];
  const suggested = picks === undefined || picks.length === 0;
  if (!suggested) {
    for (const p of picks!) {
      const sheet = sheets.get(p.sheetId);
      const rowId = sheet?.rows[p.row];
      const colId = sheet?.cols[p.col];
      if (rowId && colId) targets.push({ sheetId: p.sheetId, rowId, colId });
    }
  } else {
    const graph = buildDependencyGraph(repo.store, working);
    for (const addr of graph.formulaCells()) {
      if (graph.directDependents(addr).length === 0)
        targets.push({ sheetId: addr.sheet, rowId: addr.row, colId: addr.col });
    }
    // In sheet order, then top to bottom, left to right.
    const order = new Map(screen.sheetOrder.map((id, i) => [id, i]));
    const pos = (t: (typeof targets)[number]) => {
      const sheet = sheets.get(t.sheetId)!;
      return [order.get(t.sheetId)!, sheet.rows.indexOf(t.rowId), sheet.cols.indexOf(t.colId)];
    };
    targets.sort((a, b) => {
      const [x, y] = [pos(a), pos(b)];
      return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
    });
    targets = targets.slice(-MAX_SUGGESTED);
  }

  const evaluations: Evaluation[] = snapshots.map((snap) => evaluateSnapshot(repo.store, snap));
  const workingEval =
    evaluations[unique.indexOf(current ?? '')] ?? evaluateSnapshot(repo.store, working);
  const textAt = (sheetId: string, row: number, col: number): string | null => {
    const sheet = sheets.get(sheetId);
    const rowId = sheet?.rows[row];
    const colId = sheet?.cols[col];
    if (!rowId || !colId) return null;
    const v = workingEval.getValue(sheetId, rowId, colId);
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
  };

  const outputs: ScenarioOutput[] = targets.map((t) => {
    const sheet = sheets.get(t.sheetId)!;
    const row = sheet.rows.indexOf(t.rowId);
    const col = sheet.cols.indexOf(t.colId);
    let rowLabel: string | null = null;
    for (let c = col - 1; c >= 0 && !rowLabel; c--) rowLabel = textAt(t.sheetId, row, c);
    let colLabel: string | null = null;
    for (let r = row - 1; r >= 0 && !colLabel; r--) colLabel = textAt(t.sheetId, r, col);
    const address = `${colLetters(col)}${row + 1}`;
    const label =
      rowLabel ?? (colLabel ? `${colLabel} (row ${row + 1})` : `${sheet.name}!${address}`);
    return {
      sheetId: t.sheetId,
      sheetName: sheet.name,
      address,
      label,
      values: snapshots.map((snap, i) => {
        const value = evaluations[i]!.getValue(t.sheetId, t.rowId, t.colId);
        const snapSheet = getSnapshot(repo.store, snap).sheets[t.sheetId];
        const hash = snapSheet
          ? getCellHash(repo.store, loadSheet(repo.store, snapSheet).buckets, t.rowId, t.colId)
          : undefined;
        const format = hash ? getTyped(repo.store, hash, 'cell').format : undefined;
        return {
          display: isCalcError(value) ? value.error : formatValue(value, format),
          number: typeof value === 'number' ? value : null,
        };
      }),
    };
  });
  return {
    scenarios: unique.map((name) => ({
      name,
      unsaved:
        name === current &&
        repo.refs.working !== getCommit(repo.store, repo.refs.branches[name]!).snapshot,
    })),
    outputs,
    suggested,
  };
}
