import {
  checkRules,
  formatValue,
  getCellHash,
  getCommit,
  getSnapshot,
  getTyped,
  loadSheet,
  ruleOrigin,
  snapshotLayouts,
  type GuardRule,
  type Hash,
  type Repo,
  type RuleOp,
  type RuleResult,
  type SheetLayout,
} from '@verity/core';
import { CHECK_OPS } from './check-ops';

export interface RuleFailureView {
  sheetId: string;
  row: number;
  col: number;
  /** For example "Plan!F11". */
  ref: string;
  value: string;
}

export interface RuleView {
  id: string;
  name: string;
  /** For example "Plan!F2:F13", in the version on screen. */
  range: string;
  measure: GuardRule['measure'];
  op: RuleOp;
  value: number;
  /** The rule in words, for example "every number in Plan!F2:F13 is at least 0". */
  description: string;
  status: RuleResult['status'];
  /** First few cells that break it. */
  failing: RuleFailureView[];
  failingCount: number;
  /** For "sum" rules, the total as shown. */
  total?: string;
}

export interface NewRuleInput {
  name: string;
  /** For example "Plan!F2:F13". */
  range: string;
  measure: GuardRule['measure'];
  op: RuleOp;
  value: number;
}

const FAILING_LIMIT = 10;

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseAddress(text: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})$/.exec(text.trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

/** Turns "Plan!F2:F13" into a range held by row and column IDs. */
export function rangeToIds(
  layouts: SheetLayout[],
  text: string,
): Pick<GuardRule, 'sheetId' | 'from' | 'to'> | { error: string } {
  const bang = text.lastIndexOf('!');
  const sheetName = bang >= 0 ? text.slice(0, bang).trim().replace(/^'|'$/g, '') : null;
  const layout = sheetName
    ? layouts.find((l) => l.name.toLowerCase() === sheetName.toLowerCase())
    : layouts[0];
  if (!layout) return { error: `There is no sheet called ${sheetName}` };
  const [a = '', b = a] = (bang >= 0 ? text.slice(bang + 1) : text).split(':');
  const from = parseAddress(a);
  const to = parseAddress(b);
  if (!from || !to) return { error: 'Name a cell or range such as Plan!F2:F13' };
  const rowA = layout.rows[from.row];
  const rowB = layout.rows[to.row];
  const colA = layout.cols[from.col];
  const colB = layout.cols[to.col];
  if (!rowA || !rowB || !colA || !colB)
    return { error: `${text} is outside the sheet ${layout.name}` };
  return {
    sheetId: layout.id,
    from: { rowId: rowA, colId: colA },
    to: { rowId: rowB, colId: colB },
  };
}

function locate(layouts: SheetLayout[], sheetId: string, rowId: string, colId: string) {
  const layout = layouts.find((l) => l.id === sheetId);
  const row = layout?.rows.indexOf(rowId) ?? -1;
  const col = layout?.cols.indexOf(colId) ?? -1;
  if (!layout || row < 0 || col < 0) return null;
  return { layout, row, col, ref: `${layout.name}!${colLetters(col)}${row + 1}` };
}

function rangeText(layouts: SheetLayout[], rule: GuardRule): string {
  const a = locate(layouts, rule.sheetId, rule.from.rowId, rule.from.colId);
  const b = locate(layouts, rule.sheetId, rule.to.rowId, rule.to.colId);
  if (!a || !b) return '(a deleted range)';
  const [r0, r1] = [Math.min(a.row, b.row), Math.max(a.row, b.row)];
  const [c0, c1] = [Math.min(a.col, b.col), Math.max(a.col, b.col)];
  const start = `${colLetters(c0)}${r0 + 1}`;
  const end = `${colLetters(c1)}${r1 + 1}`;
  return `${a.layout.name}!${start}${start === end ? '' : `:${end}`}`;
}

const number = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 });

export function describeRule(rule: GuardRule, range: string): string {
  const what = rule.measure === 'sum' ? `the sum of ${range}` : `every number in ${range}`;
  return `${what} ${CHECK_OPS[rule.op]} ${number(rule.value)}`;
}

/** A cell's number format in a snapshot, so values read the way the grid shows them. */
function formatOf(repo: Repo, snapshot: Hash, sheetId: string, rowId: string, colId: string) {
  const sheetHash = getSnapshot(repo.store, snapshot).sheets[sheetId];
  if (sheetHash === undefined) return undefined;
  const hash = getCellHash(repo.store, loadSheet(repo.store, sheetHash).buckets, rowId, colId);
  return hash === undefined ? undefined : getTyped(repo.store, hash, 'cell').format;
}

/** Every rule checked against one snapshot. */
export function ruleViews(repo: Repo, snapshot: Hash, rules: GuardRule[]): RuleView[] {
  const layouts = snapshotLayouts(repo.store, snapshot);
  const results = checkRules(repo.store, snapshot, rules);
  return rules.map((rule, i) => {
    const result = results[i]!;
    const range = rangeText(layouts, rule);
    const failing: RuleFailureView[] = [];
    for (const c of result.failing) {
      if (failing.length >= FAILING_LIMIT) break;
      const at = locate(layouts, rule.sheetId, c.rowId, c.colId);
      if (at)
        failing.push({
          sheetId: rule.sheetId,
          row: at.row,
          col: at.col,
          ref: at.ref,
          value: formatValue(c.value, formatOf(repo, snapshot, rule.sheetId, c.rowId, c.colId)),
        });
    }
    return {
      id: rule.id,
      name: rule.name,
      range,
      measure: rule.measure,
      op: rule.op,
      value: rule.value,
      description: describeRule(rule, range),
      status: result.status,
      failing,
      failingCount: result.failing.length,
      ...(result.total !== undefined ? { total: number(result.total) } : {}),
    };
  });
}

/** One sentence per failing rule. */
export function failureSentence(view: RuleView): string {
  if (view.status === 'missing')
    return `Guard rule “${view.name}” cannot be checked: its range was deleted.`;
  const detail =
    view.measure === 'sum'
      ? `the sum is ${view.total ?? '?'}`
      : view.failing
          .slice(0, 3)
          .map((f) => `${f.ref} is ${f.value}`)
          .join(', ') + (view.failingCount > 3 ? ` and ${view.failingCount - 3} more` : '');
  return `Guard rule “${view.name}” fails: ${detail} (${view.description}).`;
}

/**
 * Rules that pass in `before` but fail in `after`, as sentences: what a change (or a merge)
 * would newly break. Rules already failing before are not repeated.
 */
export function newFailures(
  repo: Repo,
  rules: GuardRule[],
  before: Hash | null,
  after: Hash,
): string[] {
  if (rules.length === 0) return [];
  const was = before ? ruleViews(repo, before, rules) : null;
  return ruleViews(repo, after, rules)
    .filter((v, i) => v.status !== 'pass' && (was === null || was[i]!.status === 'pass'))
    .map(failureSentence);
}

export type RuleOriginView =
  | { status: 'passing' }
  | {
      status: 'since-start' | 'found';
      commit: Hash;
      message: string;
      author: string;
      timestamp: number;
    };

export function ruleOriginView(repo: Repo, head: Hash, rule: GuardRule): RuleOriginView {
  const origin = ruleOrigin(repo.store, head, rule);
  if (origin.status === 'passing') return origin;
  const c = getCommit(repo.store, origin.commit);
  return {
    status: origin.status,
    commit: origin.commit,
    message: c.message,
    author: c.author.name,
    timestamp: c.timestamp,
  };
}
