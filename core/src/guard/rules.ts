import { evaluateSnapshot, isCalcError, type CalcValue, type Evaluation } from '../calc';
import { bisect } from '../investigate/bisect';
import { getCommit } from '../repo/history';
import { snapshotLayouts } from '../risk';
import type { ObjectStore } from '../store';
import type { ColId, Hash, RowId, SheetId } from '../types';

/** How a guard rule compares. */
export type RuleOp = '>=' | '>' | '<=' | '<' | '=' | '!=';

/**
 * A guard rule (invariant), for example "cash is at least 0 in every month" or "allocations sum
 * to 100%". The range is held by the IDs of its corner cells, so it follows its rows and columns
 * through insertions and moves; rows inserted inside the range are covered too.
 */
export interface GuardRule {
  id: string;
  name: string;
  sheetId: SheetId;
  from: { rowId: RowId; colId: ColId };
  to: { rowId: RowId; colId: ColId };
  /** Check every number in the range, or their sum. */
  measure: 'each' | 'sum';
  op: RuleOp;
  value: number;
}

export interface RuleCell {
  rowId: RowId;
  colId: ColId;
  value: CalcValue;
}

export interface RuleResult {
  ruleId: string;
  /** "missing": the sheet, or a corner row or column, no longer exists. */
  status: 'pass' | 'fail' | 'missing';
  /** Cells that break the rule (errors always do). For "sum", the cells of the range when it fails. */
  failing: RuleCell[];
  /** Numbers checked. */
  checked: number;
  /** For "sum": the total. */
  total?: number;
}

export function compareOp(actual: number, op: RuleOp, wanted: number): boolean {
  const same = Math.abs(actual - wanted) <= 1e-9 * Math.max(1, Math.abs(wanted));
  switch (op) {
    case '>=':
      return actual > wanted || same;
    case '>':
      return actual > wanted && !same;
    case '<=':
      return actual < wanted || same;
    case '<':
      return actual < wanted && !same;
    case '=':
      return same;
    case '!=':
      return !same;
  }
}

/** The cells of a rule's range in a snapshot, row by row, or null when it cannot be found. */
export function ruleCells(
  store: ObjectStore,
  snapshot: Hash,
  rule: GuardRule,
): Array<{ rowId: RowId; colId: ColId }> | null {
  const layout = snapshotLayouts(store, snapshot).find((l) => l.id === rule.sheetId);
  if (!layout) return null;
  const rows = [layout.rows.indexOf(rule.from.rowId), layout.rows.indexOf(rule.to.rowId)];
  const cols = [layout.cols.indexOf(rule.from.colId), layout.cols.indexOf(rule.to.colId)];
  if (rows.includes(-1) || cols.includes(-1)) return null;
  const [r0, r1] = [Math.min(...rows), Math.max(...rows)];
  const [c0, c1] = [Math.min(...cols), Math.max(...cols)];
  const out: Array<{ rowId: RowId; colId: ColId }> = [];
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) out.push({ rowId: layout.rows[r]!, colId: layout.cols[c]! });
  return out;
}

/**
 * Checks one rule against a snapshot. Blank and text cells are not numbers and are skipped;
 * error values always fail.
 */
export function checkRule(
  store: ObjectStore,
  snapshot: Hash,
  rule: GuardRule,
  evaluation: Evaluation = evaluateSnapshot(store, snapshot),
): RuleResult {
  const cells = ruleCells(store, snapshot, rule);
  if (!cells) return { ruleId: rule.id, status: 'missing', failing: [], checked: 0 };
  const failing: RuleCell[] = [];
  const numbers: RuleCell[] = [];
  for (const { rowId, colId } of cells) {
    const value = evaluation.getValue(rule.sheetId, rowId, colId);
    if (isCalcError(value)) failing.push({ rowId, colId, value });
    else if (typeof value === 'number') numbers.push({ rowId, colId, value });
  }
  if (rule.measure === 'sum') {
    const total = numbers.reduce((s, c) => s + (c.value as number), 0);
    const ok = failing.length === 0 && compareOp(total, rule.op, rule.value);
    return {
      ruleId: rule.id,
      status: ok ? 'pass' : 'fail',
      failing: ok ? [] : [...failing, ...numbers],
      checked: numbers.length,
      total,
    };
  }
  for (const c of numbers) if (!compareOp(c.value as number, rule.op, rule.value)) failing.push(c);
  return {
    ruleId: rule.id,
    status: failing.length === 0 ? 'pass' : 'fail',
    failing,
    checked: numbers.length,
  };
}

/** Checks several rules against one snapshot (calculating it once). */
export function checkRules(store: ObjectStore, snapshot: Hash, rules: GuardRule[]): RuleResult[] {
  if (rules.length === 0) return [];
  const evaluation = evaluateSnapshot(store, snapshot);
  return rules.map((rule) => checkRule(store, snapshot, rule, evaluation));
}

export type RuleOrigin =
  /** The rule holds in `head`. */
  | { status: 'passing' }
  /** It already failed in the first version. */
  | { status: 'since-start'; commit: Hash }
  /** The first version (on the main line back from `head`) where it failed. */
  | { status: 'found'; commit: Hash; lastGood: Hash; checks: number };

/** Finds the version that introduced a rule's failure, by bisecting back to the first version. */
export function ruleOrigin(store: ObjectStore, head: Hash, rule: GuardRule): RuleOrigin {
  const passes = (commit: Hash) =>
    checkRule(store, getCommit(store, commit).snapshot, rule).status === 'pass';
  let root = head;
  while (getCommit(store, root).parents[0] !== undefined) root = getCommit(store, root).parents[0]!;
  if (passes(head)) return { status: 'passing' };
  if (root === head || !passes(root)) return { status: 'since-start', commit: root };
  const result = bisect(store, root, head, passes);
  if (result.status !== 'found') return { status: 'since-start', commit: root };
  return {
    status: 'found',
    commit: result.firstBad,
    lastGood: result.lastGood,
    checks: result.steps.length,
  };
}
