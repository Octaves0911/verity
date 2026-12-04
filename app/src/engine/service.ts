import {
  addSheet as addSheetCore,
  ancestors,
  moveBranch,
  MemoryObjectStore,
  allBranchTips,
  bucketOf,
  cellInputText,
  commit as commitVersion,
  createBranch as createBranchCore,
  createFormulaContext,
  createRepo,
  createSheetData,
  deleteBranch as deleteBranchCore,
  deleteCols as deleteColsCore,
  deleteRows as deleteRowsCore,
  deleteSheet as deleteSheetCore,
  diffSnapshots,
  discardChanges as discardCore,
  emptyWorkbook,
  evaluateSnapshot,
  exportCsv,
  exportXlsx,
  formatValue,
  formulaFromJson,
  formulaToJson,
  getCellHash,
  getCommit,
  getSnapshot,
  getTyped,
  headCommitHash,
  importFile,
  init,
  isAncestor,
  insertCols as insertColsCore,
  insertRows as insertRowsCore,
  isDirty,
  listBranches,
  loadSheet,
  log as logCore,
  mergeBranch as mergeCore,
  mergeSnapshots,
  newId,
  parseCellInput,
  planMerge as planMergeCore,
  planRevert as planRevertCore,
  renameBranch as renameBranchCore,
  renameSheet as renameSheetCore,
  requireInitialized,
  revertCommit,
  semanticDiff as semanticCore,
  setCells as setCellsCore,
  setWorking,
  switchBranch as switchCore,
  toCellData,
  translateFormula,
  updateWorking,
  verifyIntegrity as verifyCore,
  viewCommit as viewCore,
  writeWorkbook,
  type Author,
  type CellData,
  type CellEdit,
  type ObjectStore,
  type Evaluation,
  type Hash,
  type ImportReport,
  type Resolutions,
  type SheetLayout,
} from '@verity/core';
import type {
  AsyncEngine,
  CellEditInput,
  CommitDetail,
  Recoverable,
  CellView,
  CellWindow,
  CreateWorkbookInput,
  EditResult,
  LogItem,
  MergePlanView,
  MergeView,
  RevertPlanView,
  RevertView,
  SheetView,
  VersionRef,
  WorkbookState,
  WorkbookSummary,
} from './api';
import {
  deleteWorkbookRecord,
  listWorkbookRecords,
  readStoredRepo,
  renameWorkbookRecord,
  savePreview,
  PersistentWorkbook,
  type ProposalComment,
  type ProposalRecord,
  type SaveHooks,
  type VerityDatabase,
} from './persist';
import { adminList, isControlled, READ_ONLY_MESSAGE, roleOf, sameName } from './access';
import { buildCompare } from './compare';
import { copyReachable, transfer } from './sharing';
import { buildShowcase, PRIYA, SAM } from './showcase';
import { buildPreview } from './preview';
import type { PullRequestResult, UpstreamStatus } from './api';
import { previewMerge as previewMergeView, type MergeChoices } from './merge-view';
import { previewRevert as previewRevertView } from './revert-view';
import { cellHistoryView, runBisect, type BisectInput } from './investigate';
import {
  newFailures,
  rangeToIds,
  ruleOriginView,
  ruleViews,
  type NewRuleInput,
} from './rules-view';
import { compareScenarios as compareScenariosCore, type OutputPick } from './scenario-compare';
import {
  anchorFor,
  describeComments,
  reviewProposal,
  summarize as summarizeProposal,
  type ProposalView,
} from './proposals';
import { summarizeChanges } from './summary';

export class ServiceError extends Error {
  constructor(
    public readonly code:
      'NO_WORKBOOK_OPEN' | 'INVALID_INPUT' | 'UNRESOLVED_CONFLICTS' | 'FORBIDDEN',
    message: string,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

/** How many edit steps can be undone. */
/** Scenarios Verity keeps for itself (fetched upstream, pull request heads): not listed in the UI. */
const HIDDEN_SCENARIO_PREFIXES = ['upstream/', 'pr/'];
const isHiddenScenario = (name: string) =>
  HIDDEN_SCENARIO_PREFIXES.some((prefix) => name.startsWith(prefix));
/** Most guard rules per workbook. */
const RULE_LIMIT = 50;
const UNDO_LIMIT = 200;

export interface EngineServiceOptions {
  now?: () => number;
  /** Test hooks for the storage layer. */
  saveHooks?: () => SaveHooks;
}

/**
 * The engine as a service: owns the open workbook, keeps it saved, and answers the UI.
 *
 * Calls run one at a time, in order. Every change (cell edits as well as versions, scenarios,
 * merges and undo) is saved before the call returns, and if saving fails the change is rolled back
 * in memory too. So what the page shows is always what is stored.
 */
export class EngineService implements AsyncEngine {
  private current: PersistentWorkbook | null = null;
  private author: Author = { name: 'You' };
  private chain: Promise<unknown> = Promise.resolve();
  private saveError: WorkbookState['saveError'] = null;
  private evaluation: Evaluation | null = null;
  /** Working-tree snapshots to step back to (undo) and forward to (redo), newest last. */
  private undoStack: Hash[] = [];
  private redoStack: Hash[] = [];
  private readonly now: () => number;

  constructor(
    private readonly db: VerityDatabase,
    private readonly options: EngineServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  /* ------------------------------------------------------------------------ */
  /* Plumbing                                                                 */
  /* ------------------------------------------------------------------------ */

  /** Runs calls strictly one after another, whatever happens to the previous one. */
  private run<T>(task: () => T | Promise<T>): Promise<T> {
    const result = this.chain.then(task);
    this.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Like `run`, for calls that change the workbook: only an admin of it may make them. */
  private write<T>(task: () => T | Promise<T>): Promise<T> {
    return this.run(() => {
      this.requireAdmin();
      return task();
    });
  }
  private requireAdmin(): void {
    if (roleOf(this.open().record, this.author.name) !== 'admin')
      throw new ServiceError('FORBIDDEN', READ_ONLY_MESSAGE);
  }
  private open(): PersistentWorkbook {
    if (!this.current) throw new ServiceError('NO_WORKBOOK_OPEN', 'Open a workbook first');
    return this.current;
  }

  private hooks(): SaveHooks {
    return this.options.saveHooks?.() ?? {};
  }

  /** Applies a history change and saves it. If saving fails, the change is undone in memory. */
  private async durable<T>(change: (wb: PersistentWorkbook) => T): Promise<T> {
    const wb = this.open();
    const before = structuredClone(wb.repo.refs);
    const result = change(wb);
    try {
      await wb.save(this.hooks());
    } catch (error) {
      wb.repo.refs = before;
      throw error;
    }
    this.saveError = null;
    return result;
  }

  private evaluate(snapshot: Hash): Evaluation {
    const wb = this.open();
    if (this.evaluation?.snapshot !== snapshot)
      this.evaluation = evaluateSnapshot(wb.repo.store, snapshot);
    return this.evaluation;
  }

  private layouts(snapshot: Hash): SheetLayout[] {
    const wb = this.open();
    const snap = getSnapshot(wb.repo.store, snapshot);
    return snap.sheetOrder.map((id) => {
      const sheet = loadSheet(wb.repo.store, snap.sheets[id]!);
      return { id, name: sheet.name, rows: sheet.rows, cols: sheet.cols };
    });
  }

  private state(): WorkbookState {
    const wb = this.open();
    const { head, working } = requireInitialized(wb.repo);
    return {
      workbookId: wb.record.id,
      name: wb.record.name,
      head:
        head.kind === 'branch'
          ? { kind: 'branch', name: head.name }
          : { kind: 'detached', commit: head.commit },
      headCommit: headCommitHash(wb.repo),
      dirty: isDirty(wb.repo),
      branches: listBranches(wb.repo).filter((b) => !isHiddenScenario(b.name)),
      access: {
        controlled: isControlled(wb.record),
        role: roleOf(wb.record, this.author.name),
        owner: wb.record.owner ?? null,
        admins: adminList(wb.record),
        user: this.author.name,
      },
      upstream: wb.record.upstream ?? null,
      demo: wb.record.demo === true,
      sheets: this.layouts(working).map((l) => ({
        id: l.id,
        name: l.name,
        rowCount: l.rows.length,
        colCount: l.cols.length,
      })),
      lastSavedAt: wb.record.updatedAt,
      saveError: this.saveError,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  private snapshotOf(version: VersionRef): Hash {
    const wb = this.open();
    switch (version.kind) {
      case 'working':
        return requireInitialized(wb.repo).working;
      case 'commit':
        return getCommit(wb.repo.store, version.hash).snapshot;
      case 'branch': {
        const tip = wb.repo.refs.branches[version.name];
        if (tip === undefined)
          throw new ServiceError('INVALID_INPUT', `Scenario not found: ${version.name}`);
        return getCommit(wb.repo.store, tip).snapshot;
      }
    }
  }

  private async closeCurrent(): Promise<void> {
    this.current = null;
    this.evaluation = null;
    this.saveError = null;
    this.resetUndo();
  }

  private resetUndo(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  /**
   * Changes the working tree and saves it before returning, recording an undo step. If the save
   * fails, the change is undone in memory too. `change` returns the new snapshot; nothing happens
   * when it returns the same one.
   */
  private async editWorking(
    change: (store: ObjectStore, snapshot: Hash) => Hash,
  ): Promise<WorkbookState> {
    const wb = this.open();
    const before = requireInitialized(wb.repo).working;
    const after = this.durableEdit(() => updateWorking(wb.repo, change));
    if ((await after) !== before) {
      this.undoStack.push(before);
      if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
      this.redoStack = [];
    }
    return this.state();
  }

  /** Runs a working-tree change and saves it; on a failed save the working tree is put back. */
  private async durableEdit<T>(change: () => T): Promise<T> {
    const wb = this.open();
    const before = structuredClone(wb.repo.refs);
    const result = change();
    if (wb.repo.refs.working === before.working) return result;
    try {
      await wb.save(this.hooks());
      this.saveError = null;
    } catch (error) {
      wb.repo.refs = before;
      const code = (error as { code?: string }).code ?? 'SAVE_FAILED';
      this.saveError = { code, message: (error as Error).message };
      throw error;
    }
    return result;
  }

  private sheetIn(snapshot: Hash, sheetId: string) {
    const wb = this.open();
    const hash = getSnapshot(wb.repo.store, snapshot).sheets[sheetId];
    if (hash === undefined) throw new ServiceError('INVALID_INPUT', `Unknown sheet: ${sheetId}`);
    return loadSheet(wb.repo.store, hash);
  }

  /* ------------------------------------------------------------------------ */
  /* API                                                                      */
  /* ------------------------------------------------------------------------ */

  setAuthor(author: Author) {
    return this.run(() => {
      if (!author || typeof author.name !== 'string' || author.name.trim() === '') {
        throw new ServiceError('INVALID_INPUT', 'An author needs a name');
      }
      this.author = { name: author.name.trim(), ...(author.email ? { email: author.email } : {}) };
    });
  }

  listWorkbooks() {
    return this.run(async (): Promise<WorkbookSummary[]> => {
      const out: WorkbookSummary[] = [];
      for (const record of await listWorkbookRecords(this.db)) {
        let preview = record.preview;
        if (!preview || preview.at < record.updatedAt) {
          // Out of date: work it out again (read-only) and keep it for next time.
          try {
            const repo =
              this.current?.record.id === record.id
                ? this.current.repo
                : await readStoredRepo(this.db, record.id);
            const fresh = repo ? buildPreview(repo, record.updatedAt) : null;
            if (fresh) {
              preview = fresh;
              await savePreview(this.db, record.id, fresh);
            }
          } catch {
            // A card without a picture is better than no list.
          }
        }
        out.push({
          id: record.id,
          name: record.name,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
          role: roleOf(record, this.author.name),
          ...(record.demo || record.demoClone ? { demo: true } : {}),
          ...(record.owner ? { owner: record.owner } : {}),
          ...(record.upstream ? { upstreamName: record.upstream.name } : {}),
          ...(preview ? { preview } : {}),
        });
      }
      return out;
    });
  }

  /** Renames any stored workbook (the home screen's card menu). */
  renameStoredWorkbook(id: string, name: string) {
    return this.run(async () => {
      const clean = name.trim();
      if (clean === '') throw new ServiceError('INVALID_INPUT', 'A workbook needs a name');
      if (clean.length > 120)
        throw new ServiceError('INVALID_INPUT', 'Keep the name under 120 characters');
      const record = await this.db.workbooks.get(id);
      if (record && roleOf(record, this.author.name) !== 'admin')
        throw new ServiceError('FORBIDDEN', 'Only an admin can rename this workbook.');
      await renameWorkbookRecord(this.db, id, clean);
      if (this.current?.record.id === id) this.current.record.name = clean;
    });
  }

  createWorkbook(input: CreateWorkbookInput) {
    return this.run(async () => {
      await this.closeCurrent();
      const name = input.name.trim() || 'Untitled workbook';
      let report: ImportReport | null = null;
      let workbook = emptyWorkbook();
      if (input.source) {
        const imported = importFile(input.source.fileName, input.source.bytes);
        workbook = imported.workbook;
        report = imported.report;
      } else {
        workbook.sheets.push(createSheetData('Sheet1', input.rows ?? 100, input.cols ?? 26, newId));
      }
      const repo = createRepo({ now: this.now });
      init(repo, workbook, {
        author: this.author,
        message: input.source ? `Start tracking ${input.source.fileName}` : 'Start tracking',
      });
      const time = this.now();
      this.current = await PersistentWorkbook.create(
        this.db,
        { id: newId(), name, createdAt: time, updatedAt: time, owner: this.author.name },
        repo,
        this.hooks(),
      );
      return { state: this.state(), report };
    });
  }

  openWorkbook(id: string) {
    return this.run(async () => {
      await this.closeCurrent();
      this.current = await PersistentWorkbook.open(this.db, id, this.now);
      return this.state();
    });
  }

  closeWorkbook() {
    return this.run(() => this.closeCurrent());
  }

  deleteWorkbook(id: string) {
    return this.run(async () => {
      const record = await this.db.workbooks.get(id);
      if (record && roleOf(record, this.author.name) !== 'admin')
        throw new ServiceError('FORBIDDEN', 'Only an admin can delete this workbook.');
      if (this.current?.record.id === id) {
        this.current = null;
        this.evaluation = null;
        this.resetUndo();
      }
      await deleteWorkbookRecord(this.db, id);
    });
  }

  renameWorkbook(name: string) {
    return this.write(async () => {
      const clean = name.trim();
      if (clean === '') throw new ServiceError('INVALID_INPUT', 'A workbook needs a name');
      await this.open().rename(clean);
      return this.state();
    });
  }

  getState() {
    return this.run(() => this.state());
  }

  getSheet(sheetId: string, window?: CellWindow) {
    return this.run((): SheetView => {
      const wb = this.open();
      const store = wb.repo.store;
      const working = requireInitialized(wb.repo).working;
      const sheet = this.sheetIn(working, sheetId);
      const ctx = createFormulaContext(this.layouts(working), sheetId);
      const evaluation = this.evaluate(working);
      const r0 = Math.max(0, window?.row0 ?? 0);
      const r1 = Math.min(sheet.rows.length - 1, window?.row1 ?? sheet.rows.length - 1);
      const c0 = Math.max(0, window?.col0 ?? 0);
      const c1 = Math.min(sheet.cols.length - 1, window?.col1 ?? sheet.cols.length - 1);
      const colIndex = new Map(sheet.cols.map((id, i) => [id, i]));

      // Read only the rows in the window: bucket -> row -> cells.
      const buckets = new Map<string, Record<string, Hash>>();
      const cells: CellView[] = [];
      for (let r = r0; r <= r1; r++) {
        const rowId = sheet.rows[r]!;
        const key = bucketOf(rowId);
        let rows = buckets.get(key);
        if (!rows) {
          const bucketHash = sheet.buckets[key];
          rows = bucketHash === undefined ? {} : getTyped(store, bucketHash, 'bucket').rows;
          buckets.set(key, rows);
        }
        const rowHash = rows[rowId];
        if (rowHash === undefined) continue;
        for (const [colId, cellHash] of Object.entries(getTyped(store, rowHash, 'row').cells)) {
          const c = colIndex.get(colId);
          if (c === undefined || c < c0 || c > c1) continue;
          const data = toCellData(getTyped(store, cellHash, 'cell'));
          const value = evaluation.getValue(sheetId, rowId, colId);
          const view: CellView = {
            row: r,
            col: c,
            input: cellInputText(data, ctx),
            value,
            display: formatValue(value, data.format),
          };
          if (data.format !== undefined) view.format = data.format;
          if (data.note !== undefined) view.note = data.note;
          cells.push(view);
        }
      }
      cells.sort((a, b) => a.row - b.row || a.col - b.col);
      return {
        sheetId,
        name: sheet.name,
        rowCount: sheet.rows.length,
        colCount: sheet.cols.length,
        cells,
      };
    });
  }

  setCells(sheetId: string, edits: CellEditInput[]) {
    return this.write((): Promise<EditResult> => {
      const wb = this.open();
      const working = requireInitialized(wb.repo).working;
      const snap = getSnapshot(wb.repo.store, working);
      const hash = snap.sheets[sheetId];
      if (hash === undefined) throw new ServiceError('INVALID_INPUT', `Unknown sheet: ${sheetId}`);
      const sheet = loadSheet(wb.repo.store, hash);
      const ctx = createFormulaContext(this.layouts(working), sheetId);

      const accepted: CellEdit[] = [];
      const rejected: EditResult['rejected'] = [];
      for (const edit of edits) {
        const rowId = sheet.rows[edit.row];
        const colId = sheet.cols[edit.col];
        if (rowId === undefined || colId === undefined || typeof edit.input !== 'string') {
          rejected.push({
            row: edit.row,
            col: edit.col,
            message: 'This cell is outside the sheet',
            position: 0,
          });
          continue;
        }
        const existingHash = getCellHash(wb.repo.store, sheet.buckets, rowId, colId);
        const existing =
          existingHash === undefined
            ? null
            : toCellData(getTyped(wb.repo.store, existingHash, 'cell'));
        const parsed = parseCellInput(edit.input, ctx, existing);
        if (!parsed.ok) {
          rejected.push({
            row: edit.row,
            col: edit.col,
            message: parsed.error,
            position: parsed.position,
          });
          continue;
        }
        accepted.push({ rowId, colId, cell: parsed.cell });
      }
      return (
        accepted.length > 0
          ? this.editWorking((store, snapshot) => setCellsCore(store, snapshot, sheetId, accepted))
          : Promise.resolve(this.state())
      ).then((state) => ({ applied: accepted.length, rejected, state }));
    });
  }

  discardChanges() {
    return this.write(() =>
      this.durable((wb) => discardCore(wb.repo)).then(() => {
        this.resetUndo();
        return this.state();
      }),
    );
  }

  undo() {
    return this.write(async () => {
      const wb = this.open();
      const previous = this.undoStack.at(-1);
      if (previous === undefined) return this.state();
      const current = requireInitialized(wb.repo).working;
      await this.durableEdit(() => setWorking(wb.repo, previous));
      this.undoStack.pop();
      this.redoStack.push(current);
      return this.state();
    });
  }

  redo() {
    return this.write(async () => {
      const wb = this.open();
      const next = this.redoStack.at(-1);
      if (next === undefined) return this.state();
      const current = requireInitialized(wb.repo).working;
      await this.durableEdit(() => setWorking(wb.repo, next));
      this.redoStack.pop();
      this.undoStack.push(current);
      return this.state();
    });
  }

  insertRows(sheetId: string, index: number, count: number) {
    return this.write(() =>
      this.editWorking((store, snap) =>
        insertRowsCore(
          store,
          snap,
          sheetId,
          index,
          Array.from({ length: checkCount(count) }, () => newId()),
        ),
      ),
    );
  }

  deleteRows(sheetId: string, first: number, count: number) {
    return this.write(() =>
      this.editWorking((store, snap) => {
        const rows = this.sheetIn(snap, sheetId).rows.slice(first, first + checkCount(count));
        return rows.length === 0 ? snap : deleteRowsCore(store, snap, sheetId, rows);
      }),
    );
  }

  insertCols(sheetId: string, index: number, count: number) {
    return this.write(() =>
      this.editWorking((store, snap) =>
        insertColsCore(
          store,
          snap,
          sheetId,
          index,
          Array.from({ length: checkCount(count) }, () => newId()),
        ),
      ),
    );
  }

  deleteCols(sheetId: string, first: number, count: number) {
    return this.write(() =>
      this.editWorking((store, snap) => {
        const cols = this.sheetIn(snap, sheetId).cols.slice(first, first + checkCount(count));
        return cols.length === 0 ? snap : deleteColsCore(store, snap, sheetId, cols);
      }),
    );
  }

  copyCells(
    sheetId: string,
    source: CellWindow,
    target: CellWindow,
    options: { cut?: boolean } = {},
  ) {
    return this.write(() =>
      this.editWorking((store, snap) => {
        const sheet = this.sheetIn(snap, sheetId);
        const ctx = createFormulaContext(this.layouts(snap), sheetId);
        const height = source.row1 - source.row0 + 1;
        const width = source.col1 - source.col0 + 1;
        if (height < 1 || width < 1) throw new ServiceError('INVALID_INPUT', 'Nothing to copy');
        const targetHeight = target.row1 - target.row0 + 1;
        const targetWidth = target.col1 - target.col0 + 1;
        // Repeat the source when the target is a whole multiple of it; otherwise paste it once.
        const tile = targetHeight % height === 0 && targetWidth % width === 0;
        const rowsOut = tile ? targetHeight : height;
        const colsOut = tile ? targetWidth : width;

        const readCell = (r: number, c: number): CellData | null => {
          const rowId = sheet.rows[r];
          const colId = sheet.cols[c];
          if (rowId === undefined || colId === undefined) return null;
          const hash = getCellHash(store, sheet.buckets, rowId, colId);
          return hash === undefined ? null : toCellData(getTyped(store, hash, 'cell'));
        };

        const edits: CellEdit[] = [];
        const written = new Set<string>();
        for (let dr = 0; dr < rowsOut; dr++) {
          for (let dc = 0; dc < colsOut; dc++) {
            const fromRow = source.row0 + (dr % height);
            const fromCol = source.col0 + (dc % width);
            const toRow = target.row0 + dr;
            const toCol = target.col0 + dc;
            const rowId = sheet.rows[toRow];
            const colId = sheet.cols[toCol];
            if (rowId === undefined || colId === undefined) continue;
            let cell = readCell(fromRow, fromCol);
            if (cell?.formula !== undefined) {
              const moved = translateFormula(
                formulaFromJson(cell.formula),
                ctx,
                toRow - fromRow,
                toCol - fromCol,
              );
              cell = { ...cell, formula: formulaToJson(moved) };
            }
            edits.push({ rowId, colId, cell });
            written.add(`${toRow}:${toCol}`);
          }
        }
        if (options.cut) {
          for (let r = source.row0; r <= source.row1; r++) {
            for (let c = source.col0; c <= source.col1; c++) {
              const rowId = sheet.rows[r];
              const colId = sheet.cols[c];
              if (rowId === undefined || colId === undefined || written.has(`${r}:${c}`)) continue;
              edits.push({ rowId, colId, cell: null });
            }
          }
        }
        return setCellsCore(store, snap, sheetId, edits);
      }),
    );
  }

  clearCells(sheetId: string, area: CellWindow) {
    return this.write(() =>
      this.editWorking((store, snap) => {
        const sheet = this.sheetIn(snap, sheetId);
        const edits: CellEdit[] = [];
        for (let r = Math.max(0, area.row0); r <= Math.min(area.row1, sheet.rows.length - 1); r++) {
          for (
            let c = Math.max(0, area.col0);
            c <= Math.min(area.col1, sheet.cols.length - 1);
            c++
          ) {
            edits.push({ rowId: sheet.rows[r]!, colId: sheet.cols[c]!, cell: null });
          }
        }
        return setCellsCore(store, snap, sheetId, edits);
      }),
    );
  }

  formatCells(sheetId: string, area: CellWindow, format: string | null) {
    return this.write(() =>
      this.editWorking((store, snap) => {
        if (format !== null && (typeof format !== 'string' || format.length > 255)) {
          throw new ServiceError('INVALID_INPUT', 'That number format is not valid');
        }
        const sheet = this.sheetIn(snap, sheetId);
        const edits: CellEdit[] = [];
        for (let r = Math.max(0, area.row0); r <= Math.min(area.row1, sheet.rows.length - 1); r++) {
          for (
            let c = Math.max(0, area.col0);
            c <= Math.min(area.col1, sheet.cols.length - 1);
            c++
          ) {
            const rowId = sheet.rows[r]!;
            const colId = sheet.cols[c]!;
            const hash = getCellHash(store, sheet.buckets, rowId, colId);
            if (hash === undefined) continue;
            const cell = toCellData(getTyped(store, hash, 'cell'));
            const next: CellData = { ...cell };
            if (format === null || format === 'General') delete next.format;
            else next.format = format;
            edits.push({ rowId, colId, cell: next });
          }
        }
        return edits.length === 0 ? snap : setCellsCore(store, snap, sheetId, edits);
      }),
    );
  }

  addSheet(name?: string) {
    return this.write(() =>
      this.editWorking((store, snap) => {
        const existing = new Set(this.layouts(snap).map((l) => l.name.toLowerCase()));
        let candidate = name?.trim() || 'Sheet';
        if (!name?.trim() || existing.has(candidate.toLowerCase())) {
          const base = name?.trim() || 'Sheet';
          let n = this.layouts(snap).length + 1;
          while (existing.has(`${base} ${n}`.toLowerCase())) n++;
          candidate = `${base} ${n}`;
        }
        return addSheetCore(store, snap, createSheetData(candidate, 100, 26, newId));
      }),
    );
  }

  renameSheet(sheetId: string, name: string) {
    return this.write(async () => {
      const clean = name.trim();
      if (clean === '') throw new ServiceError('INVALID_INPUT', 'A sheet needs a name');
      const wb = this.open();
      const taken = this.layouts(requireInitialized(wb.repo).working).some(
        (l) => l.id !== sheetId && l.name.toLowerCase() === clean.toLowerCase(),
      );
      if (taken)
        throw new ServiceError('INVALID_INPUT', `There is already a sheet called "${clean}"`);
      return this.editWorking((store, snap) => renameSheetCore(store, snap, sheetId, clean));
    });
  }

  deleteSheet(sheetId: string) {
    return this.write(async () => {
      const wb = this.open();
      if (this.layouts(requireInitialized(wb.repo).working).length <= 1) {
        throw new ServiceError('INVALID_INPUT', 'A workbook needs at least one sheet');
      }
      return this.editWorking((store, snap) => deleteSheetCore(store, snap, sheetId));
    });
  }

  commit(input: { message: string; body?: string }) {
    return this.write(() =>
      this.durable((wb) =>
        commitVersion(wb.repo, { message: input.message, body: input.body, author: this.author }),
      ).then((commit) => ({ commit, state: this.state() })),
    );
  }

  changeSummary() {
    return this.run(() => {
      const wb = this.open();
      const working = requireInitialized(wb.repo).working;
      const saved = getCommit(wb.repo.store, headCommitHash(wb.repo)).snapshot;
      const layouts = this.layouts(working);
      const diff = diffSnapshots(wb.repo.store, saved, working);
      const summary = summarizeChanges(diff, layouts, (cell, sheetId) =>
        cellInputText(cell, createFormulaContext(layouts, sheetId)),
      );
      const rules = wb.record.rules ?? [];
      if (!summary.empty && rules.length)
        summary.ruleWarnings = newFailures(wb.repo, rules, saved, working);
      return summary;
    });
  }

  createBranch(name: string, options: { from?: Hash; switchTo?: boolean } = {}) {
    return this.write(() =>
      this.durable((wb) => {
        createBranchCore(wb.repo, name.trim(), options.from ? { from: options.from } : {});
        // A scenario created at the current version can take unsaved changes along.
        if (options.switchTo !== false) switchCore(wb.repo, name.trim());
      }).then(() => {
        if (options.switchTo !== false) this.resetUndo();
        return this.state();
      }),
    );
  }

  switchBranch(name: string, options: { discard?: boolean } = {}) {
    return this.run(() =>
      this.durable((wb) => switchCore(wb.repo, name, options)).then(() => {
        this.resetUndo();
        return this.state();
      }),
    );
  }

  renameBranch(from: string, to: string) {
    return this.write(() =>
      this.durable((wb) => renameBranchCore(wb.repo, from, to)).then(() => this.state()),
    );
  }

  deleteBranch(name: string, options: { force?: boolean } = {}) {
    return this.write(() =>
      this.durable((wb) => deleteBranchCore(wb.repo, name, options)).then(() => this.state()),
    );
  }

  viewCommit(hash: Hash, options: { discard?: boolean } = {}) {
    return this.run(() =>
      this.durable((wb) => viewCore(wb.repo, hash, options)).then(() => {
        this.resetUndo();
        return this.state();
      }),
    );
  }

  log(limit?: number) {
    return this.run((): LogItem[] => {
      const wb = this.open();
      const tips = [...allBranchTips(wb.repo), headCommitHash(wb.repo)];
      return logCore(wb.repo.store, [...new Set(tips)], limit ?? Infinity).map(
        ({ hash, commit }) => ({
          hash,
          parents: commit.parents,
          message: commit.message,
          ...(commit.body ? { body: commit.body } : {}),
          author: commit.author,
          timestamp: commit.timestamp,
        }),
      );
    });
  }

  commitDetail(hash: Hash) {
    return this.run((): CommitDetail => {
      const wb = this.open();
      const store = wb.repo.store;
      const commit = getCommit(store, hash);
      const before =
        commit.parents[0] !== undefined
          ? getCommit(store, commit.parents[0]).snapshot
          : writeWorkbook(store, emptyWorkbook());
      const layouts = this.layouts(commit.snapshot);
      const changes = summarizeChanges(
        diffSnapshots(store, before, commit.snapshot),
        layouts,
        (cell, sheetId) => cellInputText(cell, createFormulaContext(layouts, sheetId)),
      );
      const branches = Object.entries(wb.repo.refs.branches);
      return {
        item: {
          hash,
          parents: commit.parents,
          message: commit.message,
          ...(commit.body ? { body: commit.body } : {}),
          author: commit.author,
          timestamp: commit.timestamp,
        },
        tipOf: branches
          .filter(([, tip]) => tip === hash)
          .map(([name]) => name)
          .sort(),
        containedIn: branches
          .filter(([, tip]) => isAncestor(store, hash, tip))
          .map(([name]) => name)
          .sort(),
        changes,
        isMerge: commit.parents.length > 1,
        isHead: headCommitHash(wb.repo) === hash,
      };
    });
  }

  diff(from: VersionRef, to: VersionRef) {
    return this.run(() =>
      diffSnapshots(this.open().repo.store, this.snapshotOf(from), this.snapshotOf(to)),
    );
  }

  semanticDiff(from: VersionRef, to: VersionRef) {
    return this.run(() =>
      semanticCore(this.open().repo.store, this.snapshotOf(from), this.snapshotOf(to)),
    );
  }

  compare(from: VersionRef, to: VersionRef) {
    return this.run(() =>
      buildCompare(this.open().repo.store, this.snapshotOf(from), this.snapshotOf(to)),
    );
  }

  planMerge(branch: string, resolutions?: Resolutions) {
    return this.run((): MergePlanView => {
      const plan = planMergeCore(this.open().repo, branch, resolutions);
      if (plan.type === 'up-to-date') return { status: 'up-to-date' };
      if (plan.type === 'fast-forward')
        return { status: 'fast-forward', commit: plan.theirsCommit };
      return { status: plan.result.unresolved > 0 ? 'conflicts' : 'ready', result: plan.result };
    });
  }

  mergeBranch(branch: string, options: { message?: string; resolutions?: Resolutions } = {}) {
    return this.write(() =>
      this.durable((wb) => mergeCore(wb.repo, branch, { author: this.author, ...options })).then(
        (outcome) => {
          if (outcome.status !== 'conflicts') this.resetUndo();
          return { outcome: outcome as MergeView, state: this.state() };
        },
      ),
    );
  }

  previewMerge(branch: string, choices: MergeChoices = {}) {
    return this.run(() => this.mergePreviewWithRules(branch, choices).preview);
  }

  /** The merge preview, plus guard rules the merge would newly break (semantic conflicts). */
  private mergePreviewWithRules(branch: string, choices: MergeChoices) {
    const wb = this.open();
    const result = previewMergeView(wb.repo, branch, choices);
    const rules = wb.record.rules ?? [];
    if (result.snapshots && rules.length) {
      result.preview.warnings.push(
        ...newFailures(wb.repo, rules, result.snapshots.ours, result.snapshots.merged),
      );
    }
    return result;
  }

  completeMerge(
    branch: string,
    options: { choices?: MergeChoices; message?: string; proposalId?: string },
  ) {
    return this.write(() => {
      // Rule warnings are for the screen; merging only needs the conflicts decided.
      const { preview, resolutions } = previewMergeView(
        this.open().repo,
        branch,
        options.choices ?? {},
      );
      if (preview.unresolved > 0) {
        throw new ServiceError(
          'UNRESOLVED_CONFLICTS',
          `${preview.unresolved} conflict(s) still need a decision`,
        );
      }
      const message = options.message?.trim() || undefined;
      return this.durable((w) =>
        mergeCore(w.repo, branch, {
          author: this.author,
          resolutions,
          ...(message ? { message } : {}),
        }),
      ).then(async (outcome) => {
        if (outcome.status !== 'conflicts') this.resetUndo();
        if (
          options.proposalId &&
          (outcome.status === 'merged' || outcome.status === 'fast-forward')
        ) {
          await this.updateProposal(options.proposalId, (p) => ({
            ...p,
            status: 'merged',
            mergedCommit: outcome.commit,
          }));
        }
        return { outcome: outcome as MergeView, state: this.state() };
      });
    });
  }

  previewRevert(commit: Hash, choices: MergeChoices = {}) {
    return this.run(() => previewRevertView(this.open().repo, commit, choices).preview);
  }

  completeRevert(commit: Hash, options: { choices?: MergeChoices; message?: string }) {
    return this.write(() => {
      const wb = this.open();
      const { preview, resolutions } = previewRevertView(wb.repo, commit, options.choices ?? {});
      if (preview.status === 'not-allowed')
        throw new ServiceError('INVALID_INPUT', preview.reason ?? 'This version cannot be undone');
      if (preview.unresolved > 0) {
        throw new ServiceError(
          'UNRESOLVED_CONFLICTS',
          `${preview.unresolved} conflict(s) still need a decision`,
        );
      }
      const message = options.message?.trim() || undefined;
      return this.durable((w) =>
        revertCommit(w.repo, commit, {
          author: this.author,
          resolutions,
          ...(message ? { message } : {}),
        }),
      ).then((outcome) => {
        if (outcome.status === 'reverted') this.resetUndo();
        return { outcome: outcome as RevertView, state: this.state() };
      });
    });
  }

  /**
   * Deleted scenarios whose versions are in no current scenario, newest first, one per name.
   * (A deleted scenario that was merged somewhere loses nothing, so it is not listed.)
   */
  private lostScenarios(): Array<{ name: string; tip: Hash; deletedAt: number }> {
    const wb = this.open();
    const tips = Object.values(wb.repo.refs.branches);
    const out: Array<{ name: string; tip: Hash; deletedAt: number }> = [];
    for (const entry of [...wb.repo.refs.reflog].reverse()) {
      if (!entry.ref.startsWith('branch/') || entry.action !== 'delete branch' || !entry.from)
        continue;
      const name = entry.ref.slice(7);
      if (out.some((o) => o.name === name) || !wb.repo.store.has(entry.from)) continue;
      const kept = tips.some((tip) => isAncestor(wb.repo.store, entry.from!, tip));
      if (!kept) out.push({ name, tip: entry.from, deletedAt: entry.timestamp });
    }
    return out;
  }

  compareScenarios(names: string[], picks?: OutputPick[]) {
    return this.run(() => {
      try {
        return compareScenariosCore(this.open().repo, names, picks);
      } catch (error) {
        if (error instanceof ServiceError || (error as { code?: string }).code) throw error;
        throw new ServiceError('INVALID_INPUT', (error as Error).message);
      }
    });
  }

  /* Investigating: blame and bisect ---------------------------------------- */

  cellHistory(sheetId: string, row: number, col: number) {
    return this.run(() => {
      try {
        return cellHistoryView(this.open().repo, sheetId, row, col);
      } catch (error) {
        if (error instanceof ServiceError || (error as { code?: string }).code) throw error;
        throw new ServiceError('INVALID_INPUT', (error as Error).message);
      }
    });
  }

  bisect(input: BisectInput) {
    return this.run(() => runBisect(this.open().repo, input));
  }

  /* Guard rules ------------------------------------------------------------ */

  /** Every guard rule, checked against what is on screen. */
  listRules() {
    return this.run(() => {
      const wb = this.open();
      return ruleViews(wb.repo, requireInitialized(wb.repo).working, wb.record.rules ?? []);
    });
  }

  addRule(input: NewRuleInput) {
    return this.write(async () => {
      const wb = this.open();
      const name = input.name.trim();
      if (name === '') throw new ServiceError('INVALID_INPUT', 'Give the rule a name');
      if (!Number.isFinite(input.value))
        throw new ServiceError('INVALID_INPUT', 'The rule needs a number to compare with');
      if (
        !['each', 'sum'].includes(input.measure) ||
        !['>=', '>', '<=', '<', '=', '!='].includes(input.op)
      )
        throw new ServiceError('INVALID_INPUT', 'Unknown kind of rule');
      const working = requireInitialized(wb.repo).working;
      const range = rangeToIds(this.layouts(working), input.range);
      if ('error' in range) throw new ServiceError('INVALID_INPUT', range.error);
      const rules = [
        ...(wb.record.rules ?? []),
        { id: newId(), name, measure: input.measure, op: input.op, value: input.value, ...range },
      ];
      if (rules.length > RULE_LIMIT)
        throw new ServiceError('INVALID_INPUT', `At most ${RULE_LIMIT} guard rules`);
      await wb.setRules(rules);
      return ruleViews(wb.repo, working, rules);
    });
  }

  deleteRule(id: string) {
    return this.write(async () => {
      const wb = this.open();
      const rules = (wb.record.rules ?? []).filter((r) => r.id !== id);
      await wb.setRules(rules);
      return ruleViews(wb.repo, requireInitialized(wb.repo).working, rules);
    });
  }

  /** The saved version that first broke a rule, on the line of versions open now. */
  ruleOrigin(id: string) {
    return this.run(() => {
      const wb = this.open();
      const rule = (wb.record.rules ?? []).find((r) => r.id === id);
      if (!rule) throw new ServiceError('INVALID_INPUT', 'That rule no longer exists');
      return ruleOriginView(wb.repo, headCommitHash(wb.repo), rule);
    });
  }

  /* Access, clones and pull requests --------------------------------------- */

  createShowcase(
    input: { fileName: string; bytes: Uint8Array },
    options: { replace?: boolean } = {},
  ) {
    return this.run(async () => {
      await this.closeCurrent();
      if (options.replace) {
        // Only demo workbooks this person may delete; anyone else's stay.
        for (const record of await listWorkbookRecords(this.db))
          if ((record.demo || record.demoClone) && roleOf(record, this.author.name) === 'admin')
            await deleteWorkbookRecord(this.db, record.id);
      }
      const imported = importFile(input.fileName, input.bytes);
      const owner = this.author.name;
      const built = buildShowcase(imported.workbook, owner, this.now());
      // The story is told with past dates; from here on the real clock applies.
      built.original.repo.now = this.now;
      built.clone.repo.now = this.now;
      const time = this.now();
      const name = 'Startup runway (full demo)';
      const cloneName = `${name} (my clone)`;
      const originalId = newId();
      const cloneId = newId();
      const created: string[] = [];
      try {
        // The clone first, so the demo itself is the newest card.
        await PersistentWorkbook.create(
          this.db,
          {
            id: cloneId,
            name: cloneName,
            createdAt: time,
            updatedAt: time,
            owner,
            demoClone: true,
            upstream: { workbookId: originalId, name, branch: 'main' },
          },
          built.clone.repo,
          this.hooks(),
        );
        created.push(cloneId);
        const original = await PersistentWorkbook.create(
          this.db,
          {
            id: originalId,
            name,
            createdAt: time,
            updatedAt: time,
            owner,
            admins: [PRIYA, SAM],
            demo: true,
            rules: built.original.rules,
          },
          built.original.repo,
          this.hooks(),
        );
        created.push(originalId);
        await this.db.proposals.bulkAdd(
          built.original.proposals.map(({ fromClone, ...proposal }) => ({
            ...proposal,
            id: newId(),
            workbookId: originalId,
            ...(fromClone
              ? { origin: { workbookId: cloneId, workbookName: cloneName, branch: fromClone } }
              : {}),
          })),
        );
        this.current = original;
      } catch (error) {
        for (const id of created) await deleteWorkbookRecord(this.db, id).catch(() => undefined);
        throw error;
      }
      return this.state();
    });
  }

  /** Sets the admins besides the owner. Only an admin can; the owner always stays one. */
  setAdmins(names: string[]) {
    return this.write(async () => {
      const wb = this.open();
      if (!isControlled(wb.record))
        throw new ServiceError(
          'INVALID_INPUT',
          'Set your name on the home page first: roles follow the name.',
        );
      const clean: string[] = [];
      for (const raw of names) {
        const name = raw.trim();
        if (name === '' || sameName(name, wb.record.owner ?? '')) continue;
        if (name.length > 60)
          throw new ServiceError('INVALID_INPUT', 'Keep names under 60 letters');
        if (!clean.some((n) => sameName(n, name))) clean.push(name);
      }
      if (clean.length > 20) throw new ServiceError('INVALID_INPUT', 'At most 20 admins');
      await wb.patchRecord({ admins: clean });
      return this.state();
    });
  }

  /** Copies a workbook's main scenario into a new workbook of your own that remembers its origin. */
  cloneWorkbook(sourceId: string, name?: string) {
    return this.run(async () => {
      const source = await this.db.workbooks.get(sourceId);
      if (!source) throw new ServiceError('INVALID_INPUT', 'That workbook no longer exists');
      const from =
        this.current?.record.id === sourceId
          ? this.current.repo
          : await readStoredRepo(this.db, sourceId);
      const branch = from?.refs.defaultBranch ?? 'main';
      const tip = from?.refs.branches[branch];
      if (!from || tip === undefined)
        throw new ServiceError('INVALID_INPUT', 'That workbook has nothing to clone yet');
      const title = (name ?? '').trim() || `${source.name} (clone)`;
      if (title.length > 120)
        throw new ServiceError('INVALID_INPUT', 'Keep the name under 120 characters');
      await this.closeCurrent();
      // Only saved versions of the main scenario travel; the original's unsaved edits stay behind.
      const repo = createRepo({ store: copyReachable(from.store, [tip]), now: this.now });
      repo.refs.defaultBranch = branch;
      moveBranch(repo, branch, tip, 'clone');
      repo.refs.head = { kind: 'branch', name: branch };
      repo.refs.working = getCommit(repo.store, tip).snapshot;
      const time = this.now();
      this.current = await PersistentWorkbook.create(
        this.db,
        {
          id: newId(),
          name: title,
          createdAt: time,
          updatedAt: time,
          owner: this.author.name,
          upstream: { workbookId: sourceId, name: source.name, branch },
        },
        repo,
        this.hooks(),
      );
      return this.state();
    });
  }

  /** How a clone stands against its original: versions to pull, versions to propose, its pull requests. */
  upstreamStatus(branch?: string) {
    return this.run(async (): Promise<UpstreamStatus | null> => {
      const wb = this.open();
      const link = wb.record.upstream;
      if (!link) return null;
      const none = { exists: false, name: link.name, behind: 0, ahead: 0, pullRequests: [] };
      const up = await readStoredRepo(this.db, link.workbookId);
      const upTip = up?.refs.branches[link.branch];
      if (!up || upTip === undefined) return none;
      const own = Object.entries(wb.repo.refs.branches)
        .filter(([n]) => !isHiddenScenario(n))
        .map(([, tip]) => tip);
      const have = ancestors(wb.repo.store, own);
      const theirs = ancestors(up.store, [upTip]);
      let behind = 0;
      for (const hash of theirs) if (!have.has(hash)) behind++;
      const head = wb.repo.refs.head;
      const name = branch ?? (head?.kind === 'branch' ? head.name : wb.repo.refs.defaultBranch);
      const tip = wb.repo.refs.branches[name];
      let ahead = 0;
      if (tip !== undefined)
        for (const hash of ancestors(wb.repo.store, [tip])) if (!theirs.has(hash)) ahead++;
      const proposals = await this.db.proposals
        .where('workbookId')
        .equals(link.workbookId)
        .toArray();
      const upName = (await this.db.workbooks.get(link.workbookId))?.name ?? link.name;
      return {
        exists: true,
        name: upName,
        behind,
        ahead,
        pullRequests: proposals
          .filter((p) => p.origin?.workbookId === wb.record.id)
          .map((p) => ({
            number: p.number,
            title: p.title,
            status: p.status,
            branch: p.origin!.branch,
          }))
          .sort((a, b) => b.number - a.number),
      };
    });
  }

  /**
   * "Pull upstream changes", first half: bring the original's latest main into this clone as the
   * scenario upstream/main. The UI then merges it like any other scenario (with the conflict editor).
   */
  fetchUpstream() {
    return this.write(async (): Promise<{ branch: string; incoming: number }> => {
      const wb = this.open();
      const link = wb.record.upstream;
      if (!link) throw new ServiceError('INVALID_INPUT', 'This workbook is not a clone');
      const up = await readStoredRepo(this.db, link.workbookId);
      const tip = up?.refs.branches[link.branch];
      if (!up || tip === undefined)
        throw new ServiceError(
          'INVALID_INPUT',
          'The workbook this was cloned from no longer exists',
        );
      transfer(up.store, wb.repo.store as MemoryObjectStore, [tip]);
      const name = `upstream/${link.branch}`;
      if (wb.repo.refs.branches[name] !== tip)
        await this.durable((w) => moveBranch(w.repo, name, tip, 'fetch upstream'));
      const own = Object.entries(wb.repo.refs.branches)
        .filter(([n]) => !isHiddenScenario(n))
        .map(([, t]) => t);
      const have = ancestors(wb.repo.store, own);
      let incoming = 0;
      for (const hash of ancestors(wb.repo.store, [tip])) if (!have.has(hash)) incoming++;
      return { branch: name, incoming };
    });
  }

  /**
   * Raises a pull request from a scenario of this clone into the original's main: the versions are
   * copied into the original as a scenario of its own (pr/N) and a proposal opens there for its
   * admins to review. Raising it again for the same scenario updates the open one.
   */
  raisePullRequest(input: { title: string; description?: string; branch?: string }) {
    return this.run(async (): Promise<PullRequestResult> => {
      const wb = this.open();
      const link = wb.record.upstream;
      if (!link) throw new ServiceError('INVALID_INPUT', 'Only a clone can raise a pull request');
      const title = input.title.trim();
      if (title === '') throw new ServiceError('INVALID_INPUT', 'Give the pull request a title');
      const head = wb.repo.refs.head;
      const branch = input.branch ?? (head?.kind === 'branch' ? head.name : '');
      const tip = wb.repo.refs.branches[branch];
      if (tip === undefined || isHiddenScenario(branch))
        throw new ServiceError('INVALID_INPUT', 'Pick a scenario of this workbook');
      if (isDirty(wb.repo))
        throw new ServiceError(
          'INVALID_INPUT',
          'Save a version first: a pull request carries saved versions only.',
        );
      const upRecord = await this.db.workbooks.get(link.workbookId);
      if (!upRecord)
        throw new ServiceError(
          'INVALID_INPUT',
          'The workbook this was cloned from no longer exists',
        );
      const up = await PersistentWorkbook.open(this.db, link.workbookId, this.now);
      const upTip = up.repo.refs.branches[link.branch];
      if (upTip === undefined)
        throw new ServiceError('INVALID_INPUT', 'The original has no main scenario to merge into');
      transfer(wb.repo.store, up.repo.store as MemoryObjectStore, [tip]);
      if (isAncestor(up.repo.store, tip, upTip))
        throw new ServiceError(
          'INVALID_INPUT',
          'Nothing to propose: the original already has every version of this scenario.',
        );
      const proposals = await this.db.proposals
        .where('workbookId')
        .equals(link.workbookId)
        .toArray();
      const existing = proposals.find(
        (p) =>
          p.status === 'open' &&
          p.origin?.workbookId === wb.record.id &&
          p.origin.branch === branch,
      );
      const number = existing?.number ?? proposals.reduce((n, p) => Math.max(n, p.number), 0) + 1;
      moveBranch(up.repo, `pr/${number}`, tip, existing ? 'update pull request' : 'pull request');
      await up.save(this.hooks());
      const time = this.now();
      if (existing) {
        await this.db.proposals.update(existing.id, {
          title,
          description: (input.description ?? existing.description).trim(),
          updatedAt: time,
        });
      } else {
        await this.db.proposals.add({
          id: newId(),
          workbookId: link.workbookId,
          number,
          title,
          description: (input.description ?? '').trim(),
          source: `pr/${number}`,
          target: link.branch,
          author: this.author.name,
          createdAt: time,
          updatedAt: time,
          status: 'open',
          mergedCommit: null,
          comments: [],
          origin: { workbookId: wb.record.id, workbookName: wb.record.name, branch },
        });
      }
      return { number, updated: existing !== undefined, upstreamName: upRecord.name };
    });
  }

  /* Change proposals ------------------------------------------------------- */

  private async proposalRecord(id: string): Promise<ProposalRecord> {
    const wb = this.open();
    const record = await this.db.proposals.get(id);
    if (!record || record.workbookId !== wb.record.id)
      throw new ServiceError('INVALID_INPUT', 'That proposal does not exist');
    return record;
  }

  private async updateProposal(
    id: string,
    change: (p: ProposalRecord) => ProposalRecord,
  ): Promise<ProposalRecord> {
    const next = { ...change(await this.proposalRecord(id)), updatedAt: this.now() };
    await this.db.proposals.put(next);
    return next;
  }

  private proposalView(record: ProposalRecord): ProposalView {
    const repo = this.open().repo;
    return {
      ...summarizeProposal(record),
      description: record.description,
      mergedCommit: record.mergedCommit,
      commentList: describeComments(repo, record),
      review:
        record.status === 'open'
          ? reviewProposal(repo, record.source, record.target, this.open().record.rules ?? [])
          : { status: 'included', incoming: 0, conflicts: 0, changes: null },
    };
  }

  listProposals() {
    return this.run(async () => {
      const wb = this.open();
      const records = await this.db.proposals.where('workbookId').equals(wb.record.id).toArray();
      const rank = { open: 0, merged: 1, closed: 2 } as const;
      return records
        .sort((a, b) => rank[a.status] - rank[b.status] || b.number - a.number)
        .map(summarizeProposal);
    });
  }

  createProposal(input: { title: string; description?: string; source: string; target: string }) {
    return this.write(async () => {
      const wb = this.open();
      const title = input.title.trim();
      if (title === '') throw new ServiceError('INVALID_INPUT', 'Give the proposal a title');
      if (input.source === input.target)
        throw new ServiceError('INVALID_INPUT', 'Choose two different scenarios');
      for (const name of [input.source, input.target]) {
        if (wb.repo.refs.branches[name] === undefined)
          throw new ServiceError('INVALID_INPUT', `Scenario not found: ${name}`);
      }
      const existing = await this.db.proposals.where('workbookId').equals(wb.record.id).toArray();
      const time = this.now();
      const record: ProposalRecord = {
        id: newId(),
        workbookId: wb.record.id,
        number: existing.reduce((n, p) => Math.max(n, p.number), 0) + 1,
        title,
        description: (input.description ?? '').trim(),
        source: input.source,
        target: input.target,
        author: this.author.name,
        createdAt: time,
        updatedAt: time,
        status: 'open',
        mergedCommit: null,
        comments: [],
      };
      await this.db.proposals.add(record);
      return this.proposalView(record);
    });
  }

  getProposal(id: string) {
    return this.run(async () => this.proposalView(await this.proposalRecord(id)));
  }

  addProposalComment(id: string, input: { text: string; cell?: string }) {
    return this.run(async () => {
      const text = input.text.trim();
      if (text === '') throw new ServiceError('INVALID_INPUT', 'Write a comment first');
      const record = await this.proposalRecord(id);
      let anchor: ProposalComment['anchor'] = null;
      if (input.cell && input.cell.trim() !== '') {
        const found = anchorFor(this.open().repo, record.source, input.cell);
        if ('error' in found) throw new ServiceError('INVALID_INPUT', found.error);
        anchor = found;
      }
      const comment: ProposalComment = {
        id: newId(),
        author: this.author.name,
        at: this.now(),
        text,
        anchor,
        resolved: false,
      };
      return this.proposalView(
        await this.updateProposal(id, (p) => ({ ...p, comments: [...p.comments, comment] })),
      );
    });
  }

  setCommentResolved(id: string, commentId: string, resolved: boolean) {
    return this.run(async () =>
      this.proposalView(
        await this.updateProposal(id, (p) => ({
          ...p,
          comments: p.comments.map((c) => (c.id === commentId ? { ...c, resolved } : c)),
        })),
      ),
    );
  }

  setProposalStatus(id: string, status: 'open' | 'closed') {
    return this.run(async () => {
      const record = await this.proposalRecord(id);
      if (
        roleOf(this.open().record, this.author.name) !== 'admin' &&
        !sameName(record.author, this.author.name)
      )
        throw new ServiceError('FORBIDDEN', 'Only an admin or the author can close a proposal.');
      if (record.status === 'merged')
        throw new ServiceError('INVALID_INPUT', 'This proposal is already merged');
      return this.proposalView(await this.updateProposal(id, (p) => ({ ...p, status })));
    });
  }

  recoverable() {
    return this.run((): Recoverable => {
      const wb = this.open();
      const { reflog, branches } = wb.repo.refs;
      const scenarios = this.lostScenarios().map((entry) => ({
        name: entry.name,
        tip: entry.tip,
        deletedAt: entry.deletedAt,
        lastMessage: getCommit(wb.repo.store, entry.tip).message,
        nameTaken: branches[entry.name] !== undefined,
      }));
      const discarded: Recoverable['discarded'] = [];
      const layouts = (snap: Hash) => this.layouts(snap);
      for (const entry of reflog) {
        if (entry.ref !== 'working' || entry.action !== 'discard' || !entry.from || !entry.to)
          continue;
        if (!wb.repo.store.has(entry.from) || !wb.repo.store.has(entry.to)) continue;
        const after = layouts(entry.from);
        const summary = summarizeChanges(
          diffSnapshots(wb.repo.store, entry.to, entry.from),
          after,
          (cell, sheetId) => cellInputText(cell, createFormulaContext(after, sheetId)),
        );
        discarded.push({
          id: entry.from,
          discardedAt: entry.timestamp,
          summary: summary.suggestedMessage,
        });
      }
      discarded.sort((a, b) => b.discardedAt - a.discardedAt);
      return {
        scenarios,
        discarded: discarded.filter((d, i, all) => all.findIndex((x) => x.id === d.id) === i),
      };
    });
  }

  restoreScenario(name: string, as?: string) {
    return this.write(() => {
      const lost = this.lostScenarios().find((entry) => entry.name === name);
      if (!lost)
        throw new ServiceError(
          'INVALID_INPUT',
          `There is no deleted scenario called ${name} to bring back`,
        );
      const tip = lost.tip;
      const target = (as ?? name).trim();
      return this.durable((w) => createBranchCore(w.repo, target, { from: tip })).then(() =>
        this.state(),
      );
    });
  }

  recoverDiscarded(id: Hash) {
    return this.write(async () => {
      const wb = this.open();
      const entry = wb.repo.refs.reflog.find(
        (e) => e.ref === 'working' && e.action === 'discard' && e.from === id,
      );
      if (!entry || !entry.to)
        throw new ServiceError('INVALID_INPUT', 'Those discarded changes are no longer available');
      // Put the discarded changes on top of what is there now, as a three-way merge.
      const working = requireInitialized(wb.repo).working;
      const result = mergeSnapshots(wb.repo.store, entry.to, working, id);
      if (result.unresolved > 0) {
        throw new ServiceError(
          'UNRESOLVED_CONFLICTS',
          `Some of the discarded changes clash with edits made since (${result.unresolved} cell(s) changed both ways)`,
        );
      }
      return this.editWorking(() => result.snapshot);
    });
  }

  planRevert(commit: Hash, options: { resolutions?: Resolutions } = {}) {
    return this.run((): RevertPlanView => {
      const plan = planRevertCore(this.open().repo, commit, options);
      if (plan.type === 'no-changes') return { status: 'no-changes' };
      return { status: plan.result.unresolved > 0 ? 'conflicts' : 'ready', result: plan.result };
    });
  }

  revert(commit: Hash, options: { resolutions?: Resolutions; message?: string } = {}) {
    return this.write(() =>
      this.durable((wb) => revertCommit(wb.repo, commit, { author: this.author, ...options })).then(
        (outcome) => {
          if (outcome.status === 'reverted') this.resetUndo();
          return { outcome: outcome as RevertView, state: this.state() };
        },
      ),
    );
  }

  exportFile(format: 'xlsx' | 'csv', version: VersionRef = { kind: 'working' }) {
    return this.run(() => {
      const wb = this.open();
      const snapshot = this.snapshotOf(version);
      const base = wb.record.name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'workbook';
      if (format === 'csv') {
        const { text } = exportCsv(wb.repo.store, snapshot);
        return { fileName: `${base}.csv`, bytes: new TextEncoder().encode(text), report: null };
      }
      const { bytes, report } = exportXlsx(wb.repo.store, snapshot);
      return { fileName: `${base}.xlsx`, bytes, report };
    });
  }

  flush() {
    return this.run(async () => {
      if (!this.current) return null;
      await this.current.save(this.hooks());
      return this.state();
    });
  }

  verifyIntegrity() {
    return this.run(() => {
      const report = verifyCore(this.open().repo);
      return { ok: report.ok, checkedObjects: report.checkedObjects, problems: report.problems };
    });
  }
}

function checkCount(count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > 10_000) {
    throw new ServiceError('INVALID_INPUT', 'Choose between 1 and 10,000 rows or columns');
  }
  return count;
}
