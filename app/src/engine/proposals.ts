import {
  ancestors,
  cellInputText,
  createFormulaContext,
  getCellHash,
  getCommit,
  getSnapshot,
  getTyped,
  isAncestor,
  loadSheet,
  mergeBaseSnapshot,
  mergeSnapshots,
  snapshotLayouts,
  toCellData,
  type GuardRule,
  type Repo,
} from '@verity/core';
import type { CompareView } from './api';
import { buildCompare } from './compare';
import { newFailures } from './rules-view';
import type { ProposalComment, ProposalRecord } from './persist';

export interface ProposalSummary {
  id: string;
  number: number;
  title: string;
  source: string;
  target: string;
  author: string;
  createdAt: number;
  updatedAt: number;
  status: ProposalRecord['status'];
  comments: number;
  openComments: number;
  /** Set when it was raised from a clone. */
  origin?: ProposalRecord['origin'];
}

export interface CommentView {
  id: string;
  author: string;
  at: number;
  text: string;
  resolved: boolean;
  /** Where the comment is pinned, as it reads now in the proposed scenario. */
  anchor: {
    sheetId: string;
    sheetName: string;
    address: string;
    row: number;
    col: number;
    cellText: string;
  } | null;
  /** The pinned row, column or sheet no longer exists. */
  anchorGone: boolean;
}

export interface ProposalReview {
  /**
   * missing: one of the scenarios no longer exists.
   * included: the target already has everything from the source.
   * fast-forward / clean / conflicts: what merging would do.
   */
  status: 'missing' | 'included' | 'fast-forward' | 'clean' | 'conflicts';
  /** Versions the source has that the target does not. */
  incoming: number;
  conflicts: number;
  /** What merging would change in the target (conflicts provisionally keep the target's value). */
  changes: CompareView | null;
  /** Guard rules the merge would newly break, as sentences. */
  ruleWarnings?: string[];
}

export interface ProposalView extends ProposalSummary {
  description: string;
  mergedCommit: string | null;
  commentList: CommentView[];
  review: ProposalReview;
}

export function summarize(record: ProposalRecord): ProposalSummary {
  return {
    id: record.id,
    number: record.number,
    title: record.title,
    source: record.source,
    target: record.target,
    author: record.author,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    status: record.status,
    comments: record.comments.length,
    openComments: record.comments.filter((c) => !c.resolved).length,
    ...(record.origin ? { origin: record.origin } : {}),
  };
}

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** What merging `source` into `target` would do, worked out without switching scenarios. */
export function reviewProposal(
  repo: Repo,
  source: string,
  target: string,
  rules: GuardRule[] = [],
): ProposalReview {
  const from = repo.refs.branches[source];
  const into = repo.refs.branches[target];
  if (from === undefined || into === undefined)
    return { status: 'missing', incoming: 0, conflicts: 0, changes: null };
  const theirs = ancestors(repo.store, [into]);
  let incoming = 0;
  for (const hash of ancestors(repo.store, [from])) if (!theirs.has(hash)) incoming++;
  const targetSnapshot = getCommit(repo.store, into).snapshot;
  if (isAncestor(repo.store, from, into))
    return { status: 'included', incoming: 0, conflicts: 0, changes: null };
  if (isAncestor(repo.store, into, from)) {
    return {
      status: 'fast-forward',
      incoming,
      conflicts: 0,
      changes: buildCompare(repo.store, targetSnapshot, getCommit(repo.store, from).snapshot),
      ruleWarnings: newFailures(repo, rules, targetSnapshot, getCommit(repo.store, from).snapshot),
    };
  }
  const base = mergeBaseSnapshot(repo.store, into, from);
  const result = mergeSnapshots(
    repo.store,
    base,
    targetSnapshot,
    getCommit(repo.store, from).snapshot,
  );
  return {
    status: result.conflicts.length > 0 ? 'conflicts' : 'clean',
    incoming,
    conflicts: result.conflicts.length,
    changes: buildCompare(repo.store, targetSnapshot, result.snapshot),
    ruleWarnings: newFailures(repo, rules, targetSnapshot, result.snapshot),
  };
}

/** Comments with their pinned cell described as it reads now in the proposed scenario. */
export function describeComments(repo: Repo, record: ProposalRecord): CommentView[] {
  const tip = repo.refs.branches[record.source] ?? record.mergedCommit;
  const snapshot = tip ? getCommit(repo.store, tip).snapshot : null;
  const layouts = snapshot ? snapshotLayouts(repo.store, snapshot) : [];
  return record.comments.map((c: ProposalComment) => {
    const base = { id: c.id, author: c.author, at: c.at, text: c.text, resolved: c.resolved };
    if (!c.anchor) return { ...base, anchor: null, anchorGone: false };
    const layout = layouts.find((l) => l.id === c.anchor!.sheetId);
    const row = layout?.rows.indexOf(c.anchor.rowId) ?? -1;
    const col = layout?.cols.indexOf(c.anchor.colId) ?? -1;
    if (!snapshot || !layout || row < 0 || col < 0)
      return { ...base, anchor: null, anchorGone: true };
    const sheetHash = getSnapshot(repo.store, snapshot).sheets[layout.id]!;
    const hash = getCellHash(
      repo.store,
      loadSheet(repo.store, sheetHash).buckets,
      c.anchor.rowId,
      c.anchor.colId,
    );
    const cellText = hash
      ? cellInputText(
          toCellData(getTyped(repo.store, hash, 'cell')),
          createFormulaContext(layouts, layout.id),
        )
      : '';
    return {
      ...base,
      anchor: {
        sheetId: layout.id,
        sheetName: layout.name,
        address: `${colLetters(col)}${row + 1}`,
        row,
        col,
        cellText,
      },
      anchorGone: false,
    };
  });
}

/** Turns "Inputs!B6" (or "B6" on `defaultSheet`) into a cell anchor in the source scenario. */
export function anchorFor(
  repo: Repo,
  source: string,
  text: string,
): { sheetId: string; rowId: string; colId: string } | { error: string } {
  const tip = repo.refs.branches[source];
  if (tip === undefined) return { error: `The scenario ${source} no longer exists` };
  const layouts = snapshotLayouts(repo.store, getCommit(repo.store, tip).snapshot);
  const bang = text.lastIndexOf('!');
  const sheetName = bang >= 0 ? text.slice(0, bang).trim().replace(/^'|'$/g, '') : null;
  const address = (bang >= 0 ? text.slice(bang + 1) : text).trim();
  const layout = sheetName
    ? layouts.find((l) => l.name.toLowerCase() === sheetName.toLowerCase())
    : layouts[0];
  const match = /^([A-Za-z]{1,3})([0-9]{1,7})$/.exec(address);
  if (!layout || !match) return { error: 'Pin it to a cell such as Inputs!B6' };
  let col = 0;
  for (const ch of match[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  const rowId = layout.rows[Number(match[2]) - 1];
  const colId = layout.cols[col - 1];
  if (!rowId || !colId) return { error: `${address} is outside the sheet ${layout.name}` };
  return { sheetId: layout.id, rowId, colId };
}
