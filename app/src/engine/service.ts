import {
  allBranchTips,
  cellEntries,
  cellInputText,
  commit as commitVersion,
  createBranch as createBranchCore,
  createFormulaContext,
  createRepo,
  createSheetData,
  deleteBranch as deleteBranchCore,
  diffSnapshots,
  discardChanges as discardCore,
  emptyWorkbook,
  evaluateSnapshot,
  exportCsv,
  exportXlsx,
  getCellHash,
  getCommit,
  getSnapshot,
  getTyped,
  headCommitHash,
  importFile,
  init,
  isDirty,
  listBranches,
  loadSheet,
  log as logCore,
  mergeBranch as mergeCore,
  newId,
  parseCellInput,
  planMerge as planMergeCore,
  planRevert as planRevertCore,
  renameBranch as renameBranchCore,
  requireInitialized,
  revertCommit,
  semanticDiff as semanticCore,
  setCells as setCellsCore,
  switchBranch as switchCore,
  toCellData,
  updateWorking,
  verifyIntegrity as verifyCore,
  viewCommit as viewCore,
  type Author,
  type CellEdit,
  type Evaluation,
  type Hash,
  type ImportReport,
  type Resolutions,
  type SheetLayout,
} from '@verity/core';
import type {
  AsyncEngine,
  CellEditInput,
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
  PersistentWorkbook,
  type SaveHooks,
  type VerityDatabase,
} from './persist';

export class ServiceError extends Error {
  constructor(
    public readonly code: 'NO_WORKBOOK_OPEN' | 'INVALID_INPUT',
    message: string,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

export interface EngineServiceOptions {
  /** Delay between the last edit and the automatic save. Default 1500 ms. */
  autosaveDelayMs?: number;
  now?: () => number;
  /** Test hooks for the storage layer. */
  saveHooks?: () => SaveHooks;
}

/**
 * The engine as a service: owns the open workbook, keeps it saved, and answers the UI.
 *
 * Calls run one at a time, in order. History changes (versions, scenarios, merges, undo) are saved
 * before the call returns, and if saving fails the change is rolled back in memory too. Cell edits
 * are saved automatically a moment after the last one.
 */
export class EngineService implements AsyncEngine {
  private current: PersistentWorkbook | null = null;
  private author: Author = { name: 'You' };
  private chain: Promise<unknown> = Promise.resolve();
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirtySinceSave = false;
  private saveError: WorkbookState['saveError'] = null;
  private evaluation: Evaluation | null = null;
  private readonly autosaveDelay: number;
  private readonly now: () => number;

  constructor(
    private readonly db: VerityDatabase,
    private readonly options: EngineServiceOptions = {},
  ) {
    this.autosaveDelay = options.autosaveDelayMs ?? 1500;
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
    this.cancelAutosave();
    this.dirtySinceSave = false;
    this.saveError = null;
    return result;
  }

  private cancelAutosave(): void {
    if (this.autosaveTimer !== null) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = null;
  }

  private scheduleAutosave(): void {
    this.dirtySinceSave = true;
    this.cancelAutosave();
    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = null;
      void this.run(() => this.saveNow()).catch(() => undefined);
    }, this.autosaveDelay);
  }

  private async saveNow(): Promise<void> {
    const wb = this.current;
    if (!wb || !this.dirtySinceSave) return;
    try {
      await wb.save(this.hooks());
      this.dirtySinceSave = false;
      this.saveError = null;
    } catch (error) {
      const code = (error as { code?: string }).code ?? 'SAVE_FAILED';
      this.saveError = { code, message: (error as Error).message };
      throw error;
    }
  }

  private evaluate(snapshot: Hash): Evaluation {
    const wb = this.open();
    if (this.evaluation?.snapshot !== snapshot) this.evaluation = evaluateSnapshot(wb.repo.store, snapshot);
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
      head: head.kind === 'branch' ? { kind: 'branch', name: head.name } : { kind: 'detached', commit: head.commit },
      headCommit: headCommitHash(wb.repo),
      dirty: isDirty(wb.repo),
      branches: listBranches(wb.repo),
      sheets: this.layouts(working).map((l) => ({ id: l.id, name: l.name, rowCount: l.rows.length, colCount: l.cols.length })),
      lastSavedAt: wb.record.updatedAt,
      saveError: this.saveError,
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
        if (tip === undefined) throw new ServiceError('INVALID_INPUT', `Scenario not found: ${version.name}`);
        return getCommit(wb.repo.store, tip).snapshot;
      }
    }
  }

  private async closeCurrent(): Promise<void> {
    this.cancelAutosave();
    if (this.current && this.dirtySinceSave) await this.saveNow();
    this.current = null;
    this.evaluation = null;
    this.dirtySinceSave = false;
    this.saveError = null;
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
    return this.run(async (): Promise<WorkbookSummary[]> =>
      (await listWorkbookRecords(this.db)).map(({ id, name, createdAt, updatedAt }) => ({ id, name, createdAt, updatedAt })),
    );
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
        { id: newId(), name, createdAt: time, updatedAt: time },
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
      if (this.current?.record.id === id) {
        this.cancelAutosave();
        this.current = null;
        this.evaluation = null;
        this.dirtySinceSave = false;
      }
      await deleteWorkbookRecord(this.db, id);
    });
  }

  renameWorkbook(name: string) {
    return this.run(async () => {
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
      const working = requireInitialized(wb.repo).working;
      const snap = getSnapshot(wb.repo.store, working);
      const hash = snap.sheets[sheetId];
      if (hash === undefined) throw new ServiceError('INVALID_INPUT', `Unknown sheet: ${sheetId}`);
      const sheet = loadSheet(wb.repo.store, hash);
      const ctx = createFormulaContext(this.layouts(working), sheetId);
      const evaluation = this.evaluate(working);
      const rowIndex = new Map(sheet.rows.map((id, i) => [id, i]));
      const colIndex = new Map(sheet.cols.map((id, i) => [id, i]));
      const inside = (r: number, c: number) =>
        !window || (r >= window.row0 && r <= window.row1 && c >= window.col0 && c <= window.col1);

      const cells: CellView[] = [];
      for (const entry of cellEntries(wb.repo.store, sheet.buckets)) {
        const r = rowIndex.get(entry.rowId);
        const c = colIndex.get(entry.colId);
        if (r === undefined || c === undefined || !inside(r, c)) continue;
        const data = toCellData(getTyped(wb.repo.store, entry.hash, 'cell'));
        const view: CellView = {
          row: r,
          col: c,
          input: cellInputText(data, ctx),
          value: evaluation.getValue(sheetId, entry.rowId, entry.colId),
        };
        if (data.format !== undefined) view.format = data.format;
        if (data.note !== undefined) view.note = data.note;
        cells.push(view);
      }
      cells.sort((a, b) => a.row - b.row || a.col - b.col);
      return { sheetId, name: sheet.name, rowCount: sheet.rows.length, colCount: sheet.cols.length, cells };
    });
  }

  setCells(sheetId: string, edits: CellEditInput[]) {
    return this.run((): EditResult => {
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
          rejected.push({ row: edit.row, col: edit.col, message: 'This cell is outside the sheet', position: 0 });
          continue;
        }
        const existingHash = getCellHash(wb.repo.store, sheet.buckets, rowId, colId);
        const existing = existingHash === undefined ? null : toCellData(getTyped(wb.repo.store, existingHash, 'cell'));
        const parsed = parseCellInput(edit.input, ctx, existing);
        if (!parsed.ok) {
          rejected.push({ row: edit.row, col: edit.col, message: parsed.error, position: parsed.position });
          continue;
        }
        accepted.push({ rowId, colId, cell: parsed.cell });
      }
      if (accepted.length > 0) {
        updateWorking(wb.repo, (store, snapshot) => setCellsCore(store, snapshot, sheetId, accepted));
        this.scheduleAutosave();
      }
      return { applied: accepted.length, rejected, state: this.state() };
    });
  }

  discardChanges() {
    return this.run(() => this.durable((wb) => discardCore(wb.repo)).then(() => this.state()));
  }

  commit(input: { message: string; body?: string }) {
    return this.run(() =>
      this.durable((wb) => commitVersion(wb.repo, { message: input.message, body: input.body, author: this.author })).then(
        (commit) => ({ commit, state: this.state() }),
      ),
    );
  }

  createBranch(name: string, from?: Hash) {
    return this.run(() => this.durable((wb) => createBranchCore(wb.repo, name, from ? { from } : {})).then(() => this.state()));
  }

  switchBranch(name: string, options: { discard?: boolean } = {}) {
    return this.run(() => this.durable((wb) => switchCore(wb.repo, name, options)).then(() => this.state()));
  }

  renameBranch(from: string, to: string) {
    return this.run(() => this.durable((wb) => renameBranchCore(wb.repo, from, to)).then(() => this.state()));
  }

  deleteBranch(name: string, options: { force?: boolean } = {}) {
    return this.run(() => this.durable((wb) => deleteBranchCore(wb.repo, name, options)).then(() => this.state()));
  }

  viewCommit(hash: Hash, options: { discard?: boolean } = {}) {
    return this.run(() => this.durable((wb) => viewCore(wb.repo, hash, options)).then(() => this.state()));
  }

  log(limit?: number) {
    return this.run((): LogItem[] => {
      const wb = this.open();
      const tips = [...allBranchTips(wb.repo), headCommitHash(wb.repo)];
      return logCore(wb.repo.store, [...new Set(tips)], limit ?? Infinity).map(({ hash, commit }) => ({
        hash,
        parents: commit.parents,
        message: commit.message,
        ...(commit.body ? { body: commit.body } : {}),
        author: commit.author,
        timestamp: commit.timestamp,
      }));
    });
  }

  diff(from: VersionRef, to: VersionRef) {
    return this.run(() => diffSnapshots(this.open().repo.store, this.snapshotOf(from), this.snapshotOf(to)));
  }

  semanticDiff(from: VersionRef, to: VersionRef) {
    return this.run(() => semanticCore(this.open().repo.store, this.snapshotOf(from), this.snapshotOf(to)));
  }

  planMerge(branch: string, resolutions?: Resolutions) {
    return this.run((): MergePlanView => {
      const plan = planMergeCore(this.open().repo, branch, resolutions);
      if (plan.type === 'up-to-date') return { status: 'up-to-date' };
      if (plan.type === 'fast-forward') return { status: 'fast-forward', commit: plan.theirsCommit };
      return { status: plan.result.unresolved > 0 ? 'conflicts' : 'ready', result: plan.result };
    });
  }

  mergeBranch(branch: string, options: { message?: string; resolutions?: Resolutions } = {}) {
    return this.run(() =>
      this.durable((wb) => mergeCore(wb.repo, branch, { author: this.author, ...options })).then((outcome) => ({
        outcome: outcome as MergeView,
        state: this.state(),
      })),
    );
  }

  planRevert(commit: Hash, options: { resolutions?: Resolutions } = {}) {
    return this.run((): RevertPlanView => {
      const plan = planRevertCore(this.open().repo, commit, options);
      if (plan.type === 'no-changes') return { status: 'no-changes' };
      return { status: plan.result.unresolved > 0 ? 'conflicts' : 'ready', result: plan.result };
    });
  }

  revert(commit: Hash, options: { resolutions?: Resolutions; message?: string } = {}) {
    return this.run(() =>
      this.durable((wb) => revertCommit(wb.repo, commit, { author: this.author, ...options })).then((outcome) => ({
        outcome: outcome as RevertView,
        state: this.state(),
      })),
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
      this.cancelAutosave();
      await this.saveNow();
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
