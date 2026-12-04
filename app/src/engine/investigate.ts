import {
  bisect,
  cellAt,
  cellHistory,
  cellInputText,
  createFormulaContext,
  evaluateSnapshot,
  formatValue,
  getCellHash,
  getSnapshot,
  loadSheet,
  getCommit,
  getTyped,
  headCommitHash,
  isCalcError,
  requireInitialized,
  snapshotLayouts,
  toCellData,
  type Author,
  type CalcValue,
  type Hash,
  type Repo,
  type SheetLayout,
} from '@verity/core';

import { CHECK_OPS, type CheckOp } from './check-ops';
import { buildCompare } from './compare';

export type { CheckOp };

/* Blame ("Who changed this?") ---------------------------------------------- */

export interface CellHistoryItem {
  commit: Hash;
  message: string;
  author: Author;
  timestamp: number;
  /** What was typed before and after (formula text or value); '' for empty. */
  before: string;
  after: string;
  kind: 'added' | 'removed' | 'changed';
  /** Only the number format changed. */
  formatOnly: boolean;
}

export interface CellHistoryView {
  sheetId: string;
  sheetName: string;
  address: string;
  /** What the cell holds on screen now. */
  current: string;
  /** The cell has an unsaved change compared with the version open now. */
  unsaved: { before: string; after: string } | null;
  /** Saved versions that changed it, newest first. */
  items: CellHistoryItem[];
  /** The list stopped at the limit; older changes exist. */
  truncated: boolean;
}

export const CELL_HISTORY_LIMIT = 100;

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** What was typed in a cell object, as the formula bar shows it, in the layout of its version. */
function inputOf(
  repo: Repo,
  hash: Hash | undefined,
  layouts: SheetLayout[],
  sheetId: string,
): { text: string; format: string | undefined } {
  if (hash === undefined) return { text: '', format: undefined };
  const cell = toCellData(getTyped(repo.store, hash, 'cell'));
  return { text: cellInputText(cell, createFormulaContext(layouts, sheetId)), format: cell.format };
}

/** A cell's content hash in a snapshot (the working tree has no commit to look it up by). */
function cellInSnapshot(
  repo: Repo,
  snapshot: Hash,
  sheetId: string,
  rowId: string,
  colId: string,
): Hash | undefined {
  const sheetHash = getSnapshot(repo.store, snapshot).sheets[sheetId];
  if (sheetHash === undefined) return undefined;
  return getCellHash(repo.store, loadSheet(repo.store, sheetHash).buckets, rowId, colId);
}

/** The history of the cell at (row, col) of a sheet on screen. */
export function cellHistoryView(
  repo: Repo,
  sheetId: string,
  row: number,
  col: number,
): CellHistoryView {
  const { working } = requireInitialized(repo);
  const layouts = snapshotLayouts(repo.store, working);
  const layout = layouts.find((l) => l.id === sheetId);
  if (!layout) throw new Error(`Unknown sheet: ${sheetId}`);
  const rowId = layout.rows[row];
  const colId = layout.cols[col];
  if (rowId === undefined || colId === undefined) throw new Error('That cell is outside the sheet');

  const head = headCommitHash(repo);
  const layoutsAt = new Map<Hash, SheetLayout[]>();
  const layoutsOf = (commit: Hash) => {
    let l = layoutsAt.get(commit);
    if (!l) {
      l = snapshotLayouts(repo.store, getCommit(repo.store, commit).snapshot);
      layoutsAt.set(commit, l);
    }
    return l;
  };

  const raw = cellHistory(repo.store, head, sheetId, rowId, colId, CELL_HISTORY_LIMIT + 1);
  const items = raw.slice(0, CELL_HISTORY_LIMIT).map((h): CellHistoryItem => {
    const commit = getCommit(repo.store, h.commit);
    const before = h.parent
      ? inputOf(repo, h.before, layoutsOf(h.parent), sheetId)
      : inputOf(repo, undefined, [], sheetId);
    const after = inputOf(repo, h.after, layoutsOf(h.commit), sheetId);
    return {
      commit: h.commit,
      message: commit.message,
      author: commit.author,
      timestamp: commit.timestamp,
      before: before.text,
      after: after.text,
      kind: h.before === undefined ? 'added' : h.after === undefined ? 'removed' : 'changed',
      formatOnly: before.text === after.text && before.format !== after.format,
    };
  });

  // The working tree: the same cell (by ID) in the version open now and on screen.
  const saved = inputOf(
    repo,
    cellAt(repo.store, head, sheetId, rowId, colId),
    layoutsOf(head),
    sheetId,
  );
  const nowHash = cellInSnapshot(repo, working, sheetId, rowId, colId);
  const now = inputOf(repo, nowHash, layouts, sheetId);
  return {
    sheetId,
    sheetName: layout.name,
    address: `${colLetters(col)}${row + 1}`,
    current: now.text,
    unsaved:
      now.text !== saved.text || now.format !== saved.format
        ? { before: saved.text, after: now.text }
        : null,
    items,
    truncated: raw.length > CELL_HISTORY_LIMIT,
  };
}

/* Bisect ("Find what broke it") -------------------------------------------- */

export interface BisectInput {
  /** A version where the check passes. */
  good: Hash;
  /** A version where it fails; defaults to the version open now. */
  bad?: Hash;
  /** The cell to check, for example "Plan!F16". */
  cell: string;
  op: CheckOp;
  /** Number or text to compare with (ignored for "no-error"). */
  value?: string;
}

export interface BisectStepView {
  commit: Hash;
  message: string;
  author: Author;
  timestamp: number;
  /** The cell's value at that version, as the grid shows it. */
  value: string;
  good: boolean;
}

export interface BisectChange {
  sheetId: string;
  /** Position now (null when the row or column is gone). */
  row: number | null;
  col: number | null;
  /** For example "Inputs!B6". */
  ref: string;
  label?: string;
  before: string;
  after: string;
}

/** How many edited cells the result lists. */
const CHANGE_LIMIT = 8;

export type BisectView =
  | { status: 'invalid'; error: string }
  | {
      status: 'found' | 'bad-passes' | 'good-fails' | 'not-ancestor';
      /** The check in words, for example "Plan!F16 is at least 12". */
      check: string;
      steps: BisectStepView[];
      /** Versions searched between good and bad. */
      searched: number;
      /** The first version where the check fails, and the one before it. */
      firstBad?: BisectStepView;
      lastGood?: BisectStepView;
      /** Cells the first bad version edited (the likely cause), first few only. */
      changes?: BisectChange[];
      /** Where the cell is, so the UI can show it and its history. */
      sheetId?: string;
      row?: number;
      col?: number;
    };

function locate(layouts: SheetLayout[], text: string) {
  const bang = text.lastIndexOf('!');
  const sheetName = bang >= 0 ? text.slice(0, bang).trim().replace(/^'|'$/g, '') : null;
  const address = (bang >= 0 ? text.slice(bang + 1) : text).trim();
  const layout = sheetName
    ? layouts.find((l) => l.name.toLowerCase() === sheetName.toLowerCase())
    : layouts[0];
  const match = /^([A-Za-z]{1,3})([0-9]{1,7})$/.exec(address);
  if (!layout) return { error: `There is no sheet called ${sheetName}` };
  if (!match) return { error: 'Name a cell such as Plan!F16' };
  let col = 0;
  for (const ch of match[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  const row = Number(match[2]) - 1;
  const rowId = layout.rows[row];
  const colId = layout.cols[col - 1];
  if (!rowId || !colId) return { error: `${address} is outside the sheet ${layout.name}` };
  return {
    layout,
    rowId,
    colId,
    row,
    col: col - 1,
    label: `${layout.name}!${match[1]!.toUpperCase()}${match[2]}`,
  };
}

/** Whether a value passes the check. A missing cell or an error fails every check. */
export function passesCheck(value: CalcValue | undefined, op: CheckOp, target: string): boolean {
  if (value === undefined || isCalcError(value)) return false;
  if (op === 'no-error') return true;
  const wanted = Number(target.replace(/,/g, ''));
  const numeric = typeof value === 'number' && target.trim() !== '' && Number.isFinite(wanted);
  if (op === '=' || op === '!=') {
    const same = numeric
      ? Math.abs((value as number) - wanted) < 1e-9
      : String(value ?? '') === target;
    return op === '=' ? same : !same;
  }
  if (!numeric) return false;
  const v = value as number;
  return op === '>='
    ? v >= wanted
    : op === '>'
      ? v > wanted
      : op === '<='
        ? v <= wanted
        : v < wanted;
}

export function runBisect(repo: Repo, input: BisectInput): BisectView {
  const store = repo.store;
  const bad = input.bad ?? headCommitHash(repo);
  if (!store.has(input.good) || !store.has(bad))
    return { status: 'invalid', error: 'Pick two saved versions' };
  const where = locate(snapshotLayouts(store, getCommit(store, bad).snapshot), input.cell);
  if ('error' in where) return { status: 'invalid', error: where.error ?? 'Unknown cell' };
  if (input.op !== 'no-error' && (input.value ?? '').trim() === '')
    return { status: 'invalid', error: 'Say what the cell should be compared with' };
  const target = (input.value ?? '').trim();
  const { layout, rowId, colId } = where;

  const views = new Map<Hash, BisectStepView>();
  const viewOf = (commit: Hash): BisectStepView => {
    const cached = views.get(commit);
    if (cached) return cached;
    const c = getCommit(store, commit);
    const layouts = snapshotLayouts(store, c.snapshot);
    const present = layouts.find((l) => l.id === layout.id);
    const exists =
      present !== undefined && present.rows.includes(rowId) && present.cols.includes(colId);
    const value = exists
      ? evaluateSnapshot(store, c.snapshot).getValue(layout.id, rowId, colId)
      : undefined;
    const cellHash = exists ? cellAt(store, commit, layout.id, rowId, colId) : undefined;
    const format = cellHash ? getTyped(store, cellHash, 'cell').format : undefined;
    const view: BisectStepView = {
      commit,
      message: c.message,
      author: c.author,
      timestamp: c.timestamp,
      value: value === undefined ? '(cell not there)' : formatValue(value, format) || '(blank)',
      good: passesCheck(value, input.op, target),
    };
    views.set(commit, view);
    return view;
  };

  const result = bisect(store, input.good, bad, (commit) => viewOf(commit).good);
  const check = `${where.label} ${CHECK_OPS[input.op]}${input.op === 'no-error' ? '' : ` ${target}`}`;
  const base = { check, sheetId: layout.id, row: where.row, col: where.col };
  if (result.status === 'not-ancestor')
    return { ...base, status: 'not-ancestor', steps: [], searched: 0 };
  const steps = result.steps.map((s) => viewOf(s.commit));
  if (result.status !== 'found') return { ...base, status: result.status, steps, searched: 0 };
  const broke = getCommit(store, result.firstBad);
  const parent = broke.parents[0];
  const changes: BisectChange[] = [];
  if (parent !== undefined) {
    const view = buildCompare(store, getCommit(store, parent).snapshot, broke.snapshot);
    for (const sheet of view.sheets)
      for (const c of sheet.edited) {
        if (changes.length >= CHANGE_LIMIT) break;
        changes.push({
          sheetId: sheet.sheetId,
          row: c.row,
          col: c.col,
          ref: `${sheet.name}!${c.address}`,
          ...(c.label ? { label: c.label } : {}),
          before: c.beforeInput ?? c.before,
          after: c.afterInput ?? c.after,
        });
      }
  }
  return {
    ...base,
    status: 'found',
    steps,
    searched: result.searched,
    firstBad: viewOf(result.firstBad),
    lastGood: viewOf(result.lastGood),
    changes,
  };
}
