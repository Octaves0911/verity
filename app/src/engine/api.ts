import type {
  Author,
  BranchInfo,
  CalcValue,
  ExportReport,
  Hash,
  ImportReport,
  IntegrityProblem,
  MergeResult,
  Resolutions,
  SemanticDiff,
  WorkbookDiff,
} from '@verity/core';

export type { ChangeSummary, SheetChangeSummary } from './summary';
export type {
  ConflictOption,
  ConflictSide,
  ConflictView,
  MergeChoice,
  MergeChoices,
  MergePreview,
} from './merge-view';
import type { MergeChoices, MergePreview } from './merge-view';
export type { RevertPreview } from './revert-view';
export type { OutputPick, ScenarioComparison, ScenarioOutput } from './scenario-compare';
export type { CommentView, ProposalReview, ProposalSummary, ProposalView } from './proposals';
import type { ProposalSummary, ProposalView } from './proposals';
export type {
  BisectChange,
  BisectInput,
  BisectStepView,
  BisectView,
  CellHistoryItem,
  CellHistoryView,
} from './investigate';
export type { CheckOp } from './check-ops';
export type { NewRuleInput, RuleFailureView, RuleOriginView, RuleView } from './rules-view';
import type { NewRuleInput, RuleOriginView, RuleView } from './rules-view';
import type { BisectInput, BisectView, CellHistoryView } from './investigate';
import type { WorkbookPreview } from './persist';
export type { WorkbookPreview } from './persist';
import type { OutputPick, ScenarioComparison } from './scenario-compare';
import type { RevertPreview } from './revert-view';

/** Work that can be brought back (kept for 30 days). */
export interface Recoverable {
  /** Deleted scenarios, newest first. */
  scenarios: Array<{
    name: string;
    tip: Hash;
    deletedAt: number;
    lastMessage: string;
    nameTaken: boolean;
  }>;
  /** Unsaved changes that were discarded, newest first. */
  discarded: Array<{ id: Hash; discardedAt: number; summary: string }>;
}
import type { ChangeSummary } from './summary';

/** The report shown after importing a file (see core's ImportReport). */
export type ImportReportView = ImportReport;

/**
 * What the UI can ask the engine to do. The engine runs in a Web Worker; every call goes through
 * `rpc.ts` and returns a promise. Everything crossing the boundary is plain data.
 */

export interface WorkbookSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** A small picture of the first sheet and a few counts, when it could be worked out. */
  preview?: WorkbookPreview;
  /** What the current user may do with it. */
  role: 'admin' | 'member';
  owner?: string;
  /** Set on a clone: the name of the workbook it came from. */
  upstreamName?: string;
  /** Part of the full demo (the demo workbook or its clone). */
  demo?: boolean;
}

export interface SheetSummary {
  id: string;
  name: string;
  rowCount: number;
  colCount: number;
}

export interface WorkbookState {
  workbookId: string;
  name: string;
  head: { kind: 'branch'; name: string } | { kind: 'detached'; commit: Hash };
  headCommit: Hash;
  /** There are edits that are not saved as a version yet. */
  dirty: boolean;
  branches: BranchInfo[];
  sheets: SheetSummary[];
  /** When the working tree was last written to the browser's storage. */
  lastSavedAt: number;
  /** Set when the last automatic save failed. */
  saveError: { code: string; message: string } | null;
  canUndo: boolean;
  canRedo: boolean;
  /** What the current user (the name set on the home page) may do here. */
  access: {
    /** Roles apply only when the owner has set a name. */
    controlled: boolean;
    role: 'admin' | 'member';
    owner: string | null;
    /** The owner first, then the other admins. */
    admins: string[];
    user: string;
  };
  /** Set on a clone: the workbook it came from. */
  upstream: { workbookId: string; name: string; branch: string } | null;
  /** This is the full demo workbook. */
  demo: boolean;
}

export interface UpstreamStatus {
  /** False when the original has been deleted. */
  exists: boolean;
  name: string;
  /** Versions of the original's main that this clone does not have. */
  behind: number;
  /** Versions of the chosen scenario that the original does not have. */
  ahead: number;
  /** This clone's pull requests, newest first. */
  pullRequests: Array<{
    number: number;
    title: string;
    status: 'open' | 'merged' | 'closed';
    branch: string;
  }>;
}

export interface PullRequestResult {
  number: number;
  /** An open pull request for the same scenario was updated instead of a new one raised. */
  updated: boolean;
  upstreamName: string;
}

export interface CellView {
  row: number;
  col: number;
  /** What the formula bar shows: formula text, or the value as typed. */
  input: string;
  value: CalcValue;
  /** The value as shown in the grid, with its number format applied. */
  display: string;
  format?: string;
  note?: string;
}

/** Inclusive, 0-based. */
export interface CellWindow {
  row0: number;
  row1: number;
  col0: number;
  col1: number;
}

export interface SheetView {
  sheetId: string;
  name: string;
  rowCount: number;
  colCount: number;
  /** Non-empty cells inside the requested window. */
  cells: CellView[];
}

export interface CellEditInput {
  row: number;
  col: number;
  /** What the person typed. "" clears the cell. */
  input: string;
}

export interface EditResult {
  applied: number;
  /** Edits that were not applied, such as formulas with a syntax error. */
  rejected: Array<{ row: number; col: number; message: string; position: number }>;
  state: WorkbookState;
}

export interface LogItem {
  hash: Hash;
  parents: Hash[];
  message: string;
  body?: string;
  author: Author;
  timestamp: number;
}

export interface CommitDetail {
  item: LogItem;
  /** Scenarios whose latest version this is. */
  tipOf: string[];
  /** Scenarios that include this version in their history. */
  containedIn: string[];
  /** What this version changed compared with its first parent (for the first version: everything). */
  changes: ChangeSummary;
  isMerge: boolean;
  /** The version currently open (the latest of the current scenario, or the one being viewed). */
  isHead: boolean;
}

/** How a cell differs between the two versions being compared. Each kind has its own colour and symbol. */
export type DiffKind = 'added' | 'removed' | 'changed' | 'impacted';

export interface DiffCellView {
  kind: DiffKind;
  /** Position in the newer version, or null when the cell's row or column is gone there. */
  row: number | null;
  col: number | null;
  /** A1 address in the newer version (or in the older one, marked "deleted", if it is gone). */
  address: string;
  /** Values as shown in the grid. */
  before: string;
  after: string;
  /** What was typed: formula text or value. Only for edited cells. */
  beforeInput?: string;
  afterInput?: string;
  /** For edited cells: whether a formula was added, removed (typed over) or edited. */
  formula?: 'none' | 'added' | 'removed' | 'edited';
  /** Numeric change of the calculated value, and as a fraction of the old value. */
  delta: number | null;
  percent: number | null;
  /** Formula hops from the nearest edit (impacted cells only). */
  depth: number | null;
  /** A final result: no other formula uses this cell (for example the runway in months). */
  isOutput?: boolean;
  /** The nearest text to the left in the same row (for example "Runway (months)"), if any. */
  label?: string;
  /** The nearest text above in the same column (for example "Cash at end"), if any. */
  header?: string;
}

export interface DiffSheetView {
  sheetId: string;
  name: string;
  status: 'added' | 'removed' | 'changed';
  renamedFrom: string | null;
  rowsInserted: number;
  rowsDeleted: number;
  rowsMoved: number;
  colsInserted: number;
  colsDeleted: number;
  colsMoved: number;
  /** Cells that were edited, in sheet order. */
  edited: DiffCellView[];
  /** Calculated cells whose value moved because of the edits, biggest change first. */
  impacted: DiffCellView[];
}

export interface RiskView {
  id: string;
  rule: string;
  severity: 'warning' | 'info';
  sheetId: string;
  sheetName: string;
  row: number | null;
  col: number | null;
  address: string;
  message: string;
}

export interface CompareView {
  sheets: DiffSheetView[];
  risks: RiskView[];
  counts: { edited: number; impacted: number; sheetsChanged: number; namedRanges: number };
  /** Long lists are cut to this many cells per sheet; the counts are complete. */
  truncated: boolean;
  /** Cells left out because they depend on NOW(), TODAY() or RAND(). */
  volatileSkipped: number;
}

export type VersionRef =
  { kind: 'working' } | { kind: 'commit'; hash: Hash } | { kind: 'branch'; name: string };

export type MergeView =
  | { status: 'up-to-date' }
  | { status: 'fast-forward'; commit: Hash }
  | { status: 'merged'; commit: Hash; result: MergeResult }
  | { status: 'conflicts'; result: MergeResult };

/** What a merge would do, without doing it. */
export type MergePlanView =
  | { status: 'up-to-date' }
  | { status: 'fast-forward'; commit: Hash }
  /** Combines cleanly; merging now would create a merge version. */
  | { status: 'ready'; result: MergeResult }
  | { status: 'conflicts'; result: MergeResult };

/** What undoing a version would do, without doing it. */
export type RevertPlanView =
  | { status: 'no-changes' }
  | { status: 'ready'; result: MergeResult }
  | { status: 'conflicts'; result: MergeResult };

export type RevertView =
  | { status: 'reverted'; commit: Hash; result: MergeResult }
  | { status: 'no-changes' }
  | { status: 'conflicts'; result: MergeResult };

export interface CreateWorkbookInput {
  name: string;
  /** Import a file. Without it, a blank workbook is created. */
  source?: { fileName: string; bytes: Uint8Array };
  rows?: number;
  cols?: number;
}

export interface EngineApi {
  setAuthor(author: Author): void;

  listWorkbooks(): WorkbookSummary[];
  createWorkbook(input: CreateWorkbookInput): { state: WorkbookState; report: ImportReport | null };
  openWorkbook(id: string): WorkbookState;
  closeWorkbook(): void;
  deleteWorkbook(id: string): void;
  renameWorkbook(name: string): WorkbookState;
  /**
   * Creates the full demo: a workbook with two weeks of history by three people (merged and
   * waiting scenarios, a conflict, proposals, failing rules, a deleted scenario) and a clone of it.
   * `bytes` is the sample model. Opens the demo.
   */
  createShowcase(
    input: { fileName: string; bytes: Uint8Array },
    /** Delete earlier demo workbooks (the demo and its clone) first, for a clean retake. */
    options?: { replace?: boolean },
  ): WorkbookState;
  /** Sets the admins besides the owner (admins only). */
  setAdmins(names: string[]): WorkbookState;
  /** Copies a workbook's main scenario into a new workbook of your own; opens it. */
  cloneWorkbook(sourceId: string, name?: string): WorkbookState;
  /** A clone's standing against its original; null when this is not a clone. */
  upstreamStatus(branch?: string): UpstreamStatus | null;
  /** Brings the original's latest main in as the scenario upstream/main, ready to merge. */
  fetchUpstream(): { branch: string; incoming: number };
  /** Raises (or updates) a pull request from a scenario of this clone into the original. */
  raisePullRequest(input: {
    title: string;
    description?: string;
    branch?: string;
  }): PullRequestResult;
  /** Renames a stored workbook without opening it. */
  renameStoredWorkbook(id: string, name: string): void;

  getState(): WorkbookState;
  getSheet(sheetId: string, window?: CellWindow): SheetView;
  setCells(sheetId: string, edits: CellEditInput[]): EditResult;
  discardChanges(): WorkbookState;
  /** Steps back through edits made in this session (undo) and forward again (redo). */
  undo(): WorkbookState;
  redo(): WorkbookState;
  insertRows(sheetId: string, index: number, count: number): WorkbookState;
  deleteRows(sheetId: string, first: number, count: number): WorkbookState;
  insertCols(sheetId: string, index: number, count: number): WorkbookState;
  deleteCols(sheetId: string, first: number, count: number): WorkbookState;
  /**
   * Copies cells like a spreadsheet paste: relative references in formulas move with the cells.
   * If the target is a whole multiple of the source size, the source is repeated to fill it (this
   * is also how fill-down works). With `cut`, the source cells are cleared afterwards.
   */
  copyCells(
    sheetId: string,
    source: CellWindow,
    target: CellWindow,
    options?: { cut?: boolean },
  ): WorkbookState;
  clearCells(sheetId: string, area: CellWindow): WorkbookState;
  /** Sets the number format (for example "#,##0" or "0%") of every non-empty cell in the area; null resets it. */
  formatCells(sheetId: string, area: CellWindow, format: string | null): WorkbookState;
  addSheet(name?: string): WorkbookState;
  renameSheet(sheetId: string, name: string): WorkbookState;
  deleteSheet(sheetId: string): WorkbookState;

  /** What "Save version" would save: the unsaved changes, and a suggested message. */
  changeSummary(): ChangeSummary;
  commit(input: { message: string; body?: string }): { commit: Hash; state: WorkbookState };
  /**
   * New scenario. By default it starts at the current version and becomes the current scenario,
   * taking any unsaved changes along.
   */
  createBranch(name: string, options?: { from?: Hash; switchTo?: boolean }): WorkbookState;
  switchBranch(name: string, options?: { discard?: boolean }): WorkbookState;
  renameBranch(from: string, to: string): WorkbookState;
  deleteBranch(name: string, options?: { force?: boolean }): WorkbookState;
  viewCommit(hash: Hash, options?: { discard?: boolean }): WorkbookState;
  log(limit?: number): LogItem[];
  commitDetail(hash: Hash): CommitDetail;

  diff(from: VersionRef, to: VersionRef): WorkbookDiff;
  semanticDiff(from: VersionRef, to: VersionRef): SemanticDiff;
  /** A review of the change from `from` to `to`: edited and impacted cells, structure changes and risks. */
  compare(from: VersionRef, to: VersionRef): CompareView;
  planMerge(branch: string, resolutions?: Resolutions): MergePlanView;
  mergeBranch(
    branch: string,
    options?: { message?: string; resolutions?: Resolutions },
  ): { outcome: MergeView; state: WorkbookState };
  /** The conflict editor's view of merging `branch` into the current scenario, with the choices so far. */
  previewMerge(branch: string, choices?: MergeChoices): MergePreview;
  /** Merges with the conflict editor's choices. Fails with UNRESOLVED_CONFLICTS if any are left. */
  completeMerge(
    branch: string,
    options: { choices?: MergeChoices; message?: string; proposalId?: string },
  ): { outcome: MergeView; state: WorkbookState };
  /** The undo screen's view of undoing a version, with the decisions so far. */
  previewRevert(commit: Hash, choices?: MergeChoices): RevertPreview;
  /** Undoes a version as a new version, with the undo screen's decisions. */
  completeRevert(
    commit: Hash,
    options: { choices?: MergeChoices; message?: string },
  ): { outcome: RevertView; state: WorkbookState };
  recoverable(): Recoverable;
  /** Change proposals (pull requests) for this workbook, open ones first. */
  listProposals(): ProposalSummary[];
  /** Proposes merging `source` into `target`. */
  createProposal(input: {
    title: string;
    description?: string;
    source: string;
    target: string;
  }): ProposalView;
  /** A proposal with its comments and a review of what merging it would do. */
  getProposal(id: string): ProposalView;
  /** Adds a comment, optionally pinned to a cell such as "Inputs!B6" in the proposed scenario. */
  addProposalComment(id: string, input: { text: string; cell?: string }): ProposalView;
  setCommentResolved(id: string, commentId: string, resolved: boolean): ProposalView;
  setProposalStatus(id: string, status: 'open' | 'closed'): ProposalView;
  /**
   * Chosen cells (or, without picks, the key results) side by side in 2 to 4 scenarios.
   * The current scenario includes unsaved changes.
   */
  compareScenarios(names: string[], picks?: OutputPick[]): ScenarioComparison;
  /** "Who changed this?" (blame): the saved versions that changed one cell, newest first. */
  cellHistory(sheetId: string, row: number, col: number): CellHistoryView;
  /** "Find what broke it" (bisect): the first version between two where a cell check fails. */
  bisect(input: BisectInput): BisectView;
  /** Guard rules (invariants), checked against what is on screen. */
  listRules(): RuleView[];
  addRule(input: NewRuleInput): RuleView[];
  deleteRule(id: string): RuleView[];
  /** The saved version that first broke a rule. */
  ruleOrigin(id: string): RuleOriginView;
  /** Brings back a deleted scenario, under its old name or `as`. */
  restoreScenario(name: string, as?: string): WorkbookState;
  /** Brings discarded changes back into the working tree, on top of what is there now. */
  recoverDiscarded(id: Hash): WorkbookState;
  planRevert(commit: Hash, options?: { resolutions?: Resolutions }): RevertPlanView;
  revert(
    commit: Hash,
    options?: { resolutions?: Resolutions; message?: string },
  ): { outcome: RevertView; state: WorkbookState };

  exportFile(
    format: 'xlsx' | 'csv',
    version?: VersionRef,
  ): { fileName: string; bytes: Uint8Array; report: ExportReport | null };
  /** Makes sure everything is written to storage. Edits are already saved as they happen. */
  flush(): WorkbookState | null;
  verifyIntegrity(): { ok: boolean; checkedObjects: number; problems: IntegrityProblem[] };
}

/** Methods the worker will dispatch. Anything else sent to it is refused. */
export const ENGINE_METHODS = [
  'setAuthor',
  'listWorkbooks',
  'createWorkbook',
  'openWorkbook',
  'closeWorkbook',
  'deleteWorkbook',
  'renameWorkbook',
  'renameStoredWorkbook',
  'createShowcase',
  'setAdmins',
  'cloneWorkbook',
  'upstreamStatus',
  'fetchUpstream',
  'raisePullRequest',
  'getState',
  'getSheet',
  'setCells',
  'discardChanges',
  'undo',
  'redo',
  'insertRows',
  'deleteRows',
  'insertCols',
  'deleteCols',
  'copyCells',
  'clearCells',
  'formatCells',
  'addSheet',
  'renameSheet',
  'deleteSheet',
  'changeSummary',
  'commit',
  'createBranch',
  'switchBranch',
  'renameBranch',
  'deleteBranch',
  'viewCommit',
  'log',
  'commitDetail',
  'diff',
  'semanticDiff',
  'compare',
  'planMerge',
  'mergeBranch',
  'previewMerge',
  'completeMerge',
  'planRevert',
  'previewRevert',
  'completeRevert',
  'recoverable',
  'listProposals',
  'createProposal',
  'getProposal',
  'addProposalComment',
  'setCommentResolved',
  'setProposalStatus',
  'compareScenarios',
  'cellHistory',
  'bisect',
  'listRules',
  'addRule',
  'deleteRule',
  'ruleOrigin',
  'restoreScenario',
  'recoverDiscarded',
  'revert',
  'exportFile',
  'flush',
  'verifyIntegrity',
] as const satisfies ReadonlyArray<keyof EngineApi>;

// Compile-time check that the list above names every method.
type Missing = Exclude<keyof EngineApi, (typeof ENGINE_METHODS)[number]>;
const allMethodsListed: Missing extends never ? true : Missing = true;
void allMethodsListed;

/** An engine call as seen from the UI: same arguments, result wrapped in a promise. */
export type AsyncEngine = {
  [K in keyof EngineApi]: (
    ...args: Parameters<EngineApi[K]>
  ) => Promise<Awaited<ReturnType<EngineApi[K]>>>;
};
