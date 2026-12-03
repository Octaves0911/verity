import { buildDependencyGraph } from '../calc/dependencies';
import { evaluateSnapshot, type Evaluation } from '../calc/evaluate';
import { semanticDiff, type SemanticDiff } from '../calc/semantic';
import { diffSnapshots } from '../diff/diff';
import type { WorkbookDiff } from '../diff/types';
import type { SheetLayout } from '../formula/types';
import { loadSheet } from '../sheets';
import type { ObjectStore } from '../store';
import type { Hash } from '../types';
import { getSnapshot } from '../workbook';
import { detectRisks, type RiskFlag, type RiskOptions } from './detect';

/** Each sheet's id, name and row and column order, in workbook order. */
export function snapshotLayouts(store: ObjectStore, snapshot: Hash): SheetLayout[] {
  const snap = getSnapshot(store, snapshot);
  return snap.sheetOrder.map((id) => {
    const sheet = loadSheet(store, snap.sheets[id]!);
    return { id, name: sheet.name, rows: sheet.rows, cols: sheet.cols };
  });
}

export interface Assessment {
  diff: WorkbookDiff;
  semantic: SemanticDiff;
  risks: RiskFlag[];
  before: { layouts: SheetLayout[]; evaluation: Evaluation };
  after: { layouts: SheetLayout[]; evaluation: Evaluation };
}

/** Everything a reviewer needs about a change: the edits, what they did to the numbers, and risks. */
export function assessChange(
  store: ObjectStore,
  before: Hash,
  after: Hash,
  options: RiskOptions = {},
): Assessment {
  const diff = diffSnapshots(store, before, after);
  const beforeEvaluation = evaluateSnapshot(store, before);
  const afterEvaluation = evaluateSnapshot(store, after);
  const semantic = semanticDiff(store, before, after, { diff, beforeEvaluation, afterEvaluation });
  const layoutsBefore = snapshotLayouts(store, before);
  const layoutsAfter = snapshotLayouts(store, after);
  const graph = buildDependencyGraph(store, after);
  const isOutput = (sheet: string, row: string, col: string) =>
    graph.directDependents({ sheet, row, col }).length === 0;
  const risks = detectRisks(
    { diff, semantic, before: layoutsBefore, after: layoutsAfter },
    { isOutput, ...options },
  );
  return {
    diff,
    semantic,
    risks,
    before: { layouts: layoutsBefore, evaluation: beforeEvaluation },
    after: { layouts: layoutsAfter, evaluation: afterEvaluation },
  };
}
