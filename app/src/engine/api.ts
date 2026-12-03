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

export type VersionRef =
  | { kind: 'working' }
  | { kind: 'commit'; hash: Hash }
  | { kind: 'branch'; name: string };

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
  copyCells(sheetId: string, source: CellWindow, target: CellWindow, options?: { cut?: boolean }): WorkbookState;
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
  planMerge(branch: string, resolutions?: Resolutions): MergePlanView;
  mergeBranch(branch: string, options?: { message?: string; resolutions?: Resolutions }): { outcome: MergeView; state: WorkbookState };
  planRevert(commit: Hash, options?: { resolutions?: Resolutions }): RevertPlanView;
  revert(commit: Hash, options?: { resolutions?: Resolutions; message?: string }): { outcome: RevertView; state: WorkbookState };

  exportFile(format: 'xlsx' | 'csv', version?: VersionRef): { fileName: string; bytes: Uint8Array; report: ExportReport | null };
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
  'planMerge',
  'mergeBranch',
  'planRevert',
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
  [K in keyof EngineApi]: (...args: Parameters<EngineApi[K]>) => Promise<Awaited<ReturnType<EngineApi[K]>>>;
};
