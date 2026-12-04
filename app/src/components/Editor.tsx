'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CellView,
  CompareView,
  EditResult,
  ImportReportView,
  WorkbookState,
} from '@/engine/api';
import { engine } from '@/engine/client';
import { parseTsv, toTsv } from '@/lib/grid/clipboard';
import { addressOf, areaLabel, areaSize, type Area, type Pos } from '@/lib/grid/geometry';
import type { Frozen } from '@/lib/grid/layout';
import { navigate, selectedArea, selectionAt, type Selection } from '@/lib/grid/selection';
import { authorName } from '@/lib/settings';
import { Dialog } from './Dialog';
import { FormulaBar } from './FormulaBar';
import { Grid, type GridCommand, type GridEditing, type GridHandle } from './Grid';
import { ComparePanel, DIFF_LEGEND, type CompareBase } from './ComparePanel';
import type { GridDiffMark } from './Grid';
import { HistoryPanel } from './HistoryPanel';
import { MergeScreen } from './MergeScreen';
import { RevertScreen } from './RevertScreen';
import { ProposalsScreen } from './ProposalsScreen';
import { AiSettingsDialog } from './AiSettingsDialog';
import { GuidedTour } from './GuidedTour';
import { BisectScreen } from './BisectScreen';
import { CellHistoryPanel } from './CellHistoryPanel';
import { GuardRulesDialog } from './GuardRulesDialog';
import { EditorSpooks, SkinToggle } from './Halloween';
import { ScenarioCompareScreen } from './ScenarioCompareScreen';
import { ImportReportPanel } from './ImportReportPanel';
import { SaveVersionDialog } from './SaveVersionDialog';
import { ScenarioMenu } from './ScenarioMenu';
import { SheetTabs } from './SheetTabs';
import { Toolbar, type ToolbarAction } from './Toolbar';

const keyOf = (row: number, col: number) => `${row}:${col}`;

function frozenKey(workbookId: string, sheetId: string) {
  return `verity:freeze:${workbookId}:${sheetId}`;
}

function readFrozen(workbookId: string, sheetId: string): Frozen {
  try {
    const raw = localStorage.getItem(frozenKey(workbookId, sheetId));
    const parsed = raw ? (JSON.parse(raw) as Frozen) : null;
    if (parsed && Number.isInteger(parsed.rows) && Number.isInteger(parsed.cols)) return parsed;
  } catch {
    // Storage can be unavailable (private mode); freezing is just not remembered then.
  }
  return { rows: 0, cols: 0 };
}

/** Areas on screen (margin 0), or to load (with a margin): the visible band plus frozen rows and columns. */
function areasToLoad(
  view: Area,
  frozen: Frozen,
  rowCount: number,
  colCount: number,
  margin = { rows: 30, cols: 8 },
): Area[] {
  const band: Area = {
    row0: Math.max(0, view.row0 - margin.rows),
    row1: Math.min(rowCount - 1, view.row1 + margin.rows),
    col0: Math.max(0, view.col0 - margin.cols),
    col1: Math.min(colCount - 1, view.col1 + margin.cols),
  };
  const areas = [band];
  if (frozen.rows > 0) areas.push({ ...band, row0: 0, row1: Math.min(frozen.rows, rowCount) - 1 });
  if (frozen.cols > 0) areas.push({ ...band, col0: 0, col1: Math.min(frozen.cols, colCount) - 1 });
  if (frozen.rows > 0 && frozen.cols > 0) {
    areas.push({
      row0: 0,
      row1: Math.min(frozen.rows, rowCount) - 1,
      col0: 0,
      col1: Math.min(frozen.cols, colCount) - 1,
    });
  }
  return areas.filter((a) => a.row1 >= a.row0 && a.col1 >= a.col0);
}

const covers = (outer: Area, inner: Area) =>
  inner.row0 >= outer.row0 &&
  inner.row1 <= outer.row1 &&
  inner.col0 >= outer.col0 &&
  inner.col1 <= outer.col1;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function Editor({ workbookId }: { workbookId: string }) {
  const grid = useRef<GridHandle>(null);
  const [state, setState] = useState<WorkbookState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [cells, setCells] = useState<Map<string, CellView>>(new Map());
  const [selection, setSelection] = useState<Selection>(selectionAt({ row: 0, col: 0 }));
  const [editing, setEditing] = useState<GridEditing | null>(null);
  const [formulaError, setFormulaError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [frozen, setFrozen] = useState<Frozen>({ rows: 0, cols: 0 });
  const [report, setReport] = useState<ImportReportView | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [saving, setSaving] = useState<{ then?: () => void } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** A switch or "open version" waiting on the unsaved-changes question. */
  const [switchPrompt, setSwitchPrompt] = useState<
    | { kind: 'switch'; name: string }
    | { kind: 'view'; hash: string }
    | { kind: 'merge'; name: string }
    | { kind: 'revert'; hash: string }
    | null
  >(null);
  /** The scenario being merged into the current one, while the merge screen is open. */
  const [merging, setMerging] = useState<string | null>(null);
  /** The version being undone, while the undo screen is open. */
  const [reverting, setReverting] = useState<string | null>(null);
  /** Whether the "compare scenarios" screen is open. */
  const [comparingScenarios, setComparingScenarios] = useState(false);
  const [bisecting, setBisecting] = useState(false);
  const [proposalsOpen, setProposalsOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  /** Counts saved versions, so the Halloween skin can send up a ghost. */
  const [savedCount, setSavedCount] = useState(0);
  /** The change proposal being merged, while the merge screen is open for it. */
  const [mergingProposal, setMergingProposal] = useState<{
    id: string;
    number: number;
    title: string;
  } | null>(null);
  /** The side panel: version history or compare. Only one is open at a time. */
  const [panel, setPanel] = useState<'history' | 'compare' | 'cell' | null>(null);
  const [compareBase, setCompareBase] = useState<CompareBase>({ kind: 'saved' });
  const [highlight, setHighlight] = useState(true);
  const [compareView, setCompareView] = useState<CompareView | null>(null);
  /** Where to put the cursor once a sheet switch (started by "go to cell") has happened. */
  const pendingSelect = useRef<Pos | null>(null);
  /** The scenario to go back to after looking at an old version. */
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [deleteScenario, setDeleteScenario] = useState<{ name: string; unmerged: boolean } | null>(
    null,
  );

  const viewArea = useRef<Area>({ row0: 0, row1: 40, col0: 0, col1: 12 });
  const loaded = useRef<Area[]>([]);
  const loadSeq = useRef(0);
  const clip = useRef<{ text: string; sheetId: string; area: Area; cut: boolean } | null>(null);

  const sheet = state?.sheets.find((s) => s.id === sheetId) ?? null;
  const readOnly = state?.head.kind === 'detached';
  const defaultBranch = state?.branches.find((b) => b.isDefault)?.name ?? 'main';
  const backTarget =
    returnTo && state?.branches.some((b) => b.name === returnTo) ? returnTo : defaultBranch;

  /* Loading cells -------------------------------------------------------- */

  const loadCells = useCallback(async (id: string, areas: Area[]) => {
    const seq = ++loadSeq.current;
    const views = await Promise.all(areas.map((a) => engine.getSheet(id, a)));
    if (seq !== loadSeq.current) return; // a newer load is on its way
    const next = new Map<string, CellView>();
    for (const view of views)
      for (const cell of view.cells) next.set(keyOf(cell.row, cell.col), cell);
    loaded.current = areas;
    setCells(next);
  }, []);

  const reload = useCallback(
    async (next?: WorkbookState) => {
      const st = next ?? state;
      const id = sheetId;
      if (!st || !id) return;
      const summary = st.sheets.find((s) => s.id === id);
      if (!summary) return;
      await loadCells(
        id,
        areasToLoad(viewArea.current, frozen, summary.rowCount, summary.colCount),
      );
    },
    [frozen, loadCells, sheetId, state],
  );

  const onViewportChange = useCallback(
    (area: Area) => {
      viewArea.current = area;
      if (!sheet || !sheetId) return;
      const onScreen = areasToLoad(area, frozen, sheet.rowCount, sheet.colCount, {
        rows: 0,
        cols: 0,
      });
      const alreadyLoaded = onScreen.every((part) => loaded.current.some((l) => covers(l, part)));
      if (!alreadyLoaded)
        void loadCells(sheetId, areasToLoad(area, frozen, sheet.rowCount, sheet.colCount));
    },
    [frozen, loadCells, sheet, sheetId],
  );

  /* Opening -------------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await engine.setAuthor({ name: authorName() });
        const opened = await engine.openWorkbook(workbookId);
        if (cancelled) return;
        setState(opened);
        setSheetId(opened.sheets[0]?.id ?? null);
        const stored = sessionStorage.getItem(`verity:import-report:${workbookId}`);
        if (stored) setReport(JSON.parse(stored) as ImportReportView);
      } catch (error) {
        if (!cancelled) setLoadError(describe(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workbookId]);

  // A new sheet: restore its frozen panes, reset the cursor, load its cells.
  useEffect(() => {
    if (!sheetId || !state) return;
    setFrozen(readFrozen(workbookId, sheetId));
    setSelection(selectionAt(pendingSelect.current ?? { row: 0, col: 0 }));
    pendingSelect.current = null;
    setEditing(null);
    loaded.current = [];
    setCells(new Map());
    // Only when the sheet changes; state updates reload through `reload`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetId, workbookId]);

  useEffect(() => {
    if (sheet && sheetId)
      void loadCells(
        sheetId,
        areasToLoad(viewArea.current, frozen, sheet.rowCount, sheet.colCount),
      );
    // Reload when the sheet size or freezing changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetId, sheet?.rowCount, sheet?.colCount, frozen, loadCells]);

  useEffect(() => {
    if (state && !editing) grid.current?.focus();
    // Focus the grid once the workbook is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.workbookId]);

  // Ctrl/Cmd+S opens "Save version" instead of the browser's "save page" dialog. It does not
  // wait for the screen to catch up: a cell still being typed in is committed first, and the
  // dialog asks the engine (which runs calls in order) what is unsaved.
  const onSaveShortcut = useRef<() => void>(() => undefined);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        onSaveShortcut.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  /* Running engine calls -------------------------------------------------- */

  const apply = useCallback(
    async (
      work: () => Promise<WorkbookState | EditResult>,
      after?: (state: WorkbookState) => void,
    ) => {
      setNotice(null);
      try {
        const result = await work();
        const next = 'state' in result ? result.state : result;
        setState(next);
        after?.(next);
        await reload(next);
        return result;
      } catch (error) {
        setNotice(describe(error));
        return null;
      }
    },
    [reload],
  );

  const area = selectedArea(selection);
  const activeCell = cells.get(keyOf(selection.active.row, selection.active.col));
  const bounds = { rows: sheet?.rowCount ?? 1, cols: sheet?.colCount ?? 1 };

  const clampSelection = (next: WorkbookState) => {
    const s = next.sheets.find((x) => x.id === sheetId);
    if (!s) return;
    const clamp = (p: Pos): Pos => ({
      row: Math.min(p.row, s.rowCount - 1),
      col: Math.min(p.col, s.colCount - 1),
    });
    setSelection((sel) => ({
      active: clamp(sel.active),
      anchor: clamp(sel.anchor),
      head: clamp(sel.head),
    }));
  };

  /* Editing -------------------------------------------------------------- */

  const startEdit = (text: string | null, source: 'cell' | 'bar' = 'cell') => {
    if (readOnly) return;
    setFormulaError(null);
    setEditing({ pos: selection.active, text: text ?? activeCell?.input ?? '', source });
  };

  // Edits are sent one after another, in the order they were made. The same edit is never sent
  // twice (Enter is followed by a blur of the cell editor, which also asks to commit).
  const commitQueue = useRef<Promise<void>>(Promise.resolve());
  const lastQueued = useRef<GridEditing | null>(null);
  const commitEdit = (move: { key: string; shift: boolean } | null): Promise<void> => {
    const current = editing;
    if (!current || !sheetId || lastQueued.current === current) return commitQueue.current;
    lastQueued.current = current;
    const id = sheetId;
    commitQueue.current = commitQueue.current
      .then(() => commitEditNow(current, id, move))
      .catch(() => undefined);
    return commitQueue.current;
  };

  const commitEditNow = async (
    current: GridEditing,
    sheetId: string,
    move: { key: string; shift: boolean } | null,
  ) => {
    const moveOn = () => {
      if (!move) return;
      const next = navigate(selection, { key: move.key, shift: move.shift }, bounds, 20);
      if (next) setSelection(next);
    };
    const send = () =>
      apply(() =>
        engine.setCells(sheetId, [
          { row: current.pos.row, col: current.pos.col, input: current.text },
        ]),
      );

    if (!current.text.trimStart().startsWith('=')) {
      // Plain values cannot be rejected: move right away, so the next keys land in the next cell.
      setEditing(null);
      moveOn();
      grid.current?.focus();
      await send();
      setFormulaError(null);
      return;
    }

    // A formula may have a mistake. Keep the editor open until the engine answers, so a rejected
    // formula stays where it was typed and nothing typed meanwhile goes to another cell.
    const result = await send();
    const rejected = result && 'rejected' in result ? result.rejected[0] : undefined;
    if (rejected) {
      setFormulaError(`${addressOf(current.pos)}: ${rejected.message}`);
      setEditing({ ...current, source: 'cell' });
      return;
    }
    setEditing(null);
    moveOn();
    grid.current?.focus();
    setFormulaError(null);
  };

  onSaveShortcut.current = () => {
    if (state?.head.kind !== 'branch' || saving) return;
    if (editing) void commitEdit(null);
    setSaving({});
  };

  const cancelEdit = () => {
    setEditing(null);
    setFormulaError(null);
    grid.current?.focus();
  };

  /* Commands -------------------------------------------------------------- */

  const copyText = (a: Area) => {
    const rows: string[][] = [];
    for (let r = a.row0; r <= a.row1; r++) {
      const row: string[] = [];
      for (let c = a.col0; c <= a.col1; c++) row.push(cells.get(keyOf(r, c))?.display ?? '');
      rows.push(row);
    }
    return toTsv(rows);
  };

  const onCommand = (command: GridCommand) => {
    if (!sheetId) return;
    switch (command.type) {
      case 'undo':
        void apply(() => engine.undo(), clampSelection);
        return;
      case 'redo':
        void apply(() => engine.redo(), clampSelection);
        return;
      case 'clear':
        void apply(() => engine.clearCells(sheetId, area));
        return;
      case 'fill': {
        const down = command.direction === 'down';
        const single = down ? area.row0 === area.row1 : area.col0 === area.col1;
        // With one row (or column) selected, copy from the one before it, as spreadsheets do.
        const source = down
          ? {
              ...area,
              row0: single ? area.row0 - 1 : area.row0,
              row1: single ? area.row0 - 1 : area.row0,
            }
          : {
              ...area,
              col0: single ? area.col0 - 1 : area.col0,
              col1: single ? area.col0 - 1 : area.col0,
            };
        const target = down
          ? { ...area, row0: single ? area.row0 : area.row0 + 1 }
          : { ...area, col0: single ? area.col0 : area.col0 + 1 };
        if (
          source.row0 < 0 ||
          source.col0 < 0 ||
          target.row0 > target.row1 ||
          target.col0 > target.col1
        )
          return;
        void apply(() => engine.copyCells(sheetId, source, target));
        return;
      }
      case 'copy':
      case 'cut': {
        const text = copyText(area);
        command.event.clipboardData.setData('text/plain', text);
        command.event.preventDefault();
        clip.current = { text, sheetId, area, cut: command.type === 'cut' };
        setNotice(
          command.type === 'cut'
            ? `Cut ${areaLabel(area)}. Paste to move it.`
            : `Copied ${areaLabel(area)}.`,
        );
        return;
      }
      case 'paste': {
        const text = command.event.clipboardData.getData('text/plain');
        command.event.preventDefault();
        const internal = clip.current;
        if (internal && internal.text === text && internal.sheetId === sheetId) {
          // Our own copy: paste cells with formulas, adjusting relative references.
          const size = areaSize(internal.area);
          const selected = areaSize(area);
          const fits = selected.rows % size.rows === 0 && selected.cols % size.cols === 0;
          const target = fits
            ? area
            : {
                row0: selection.active.row,
                row1: selection.active.row + size.rows - 1,
                col0: selection.active.col,
                col1: selection.active.col + size.cols - 1,
              };
          void apply(() => engine.copyCells(sheetId, internal.area, target, { cut: internal.cut }));
          if (internal.cut) clip.current = null;
          return;
        }
        // Text from another app: paste it as if it were typed.
        const rows = parseTsv(text);
        const edits = rows.flatMap((row, dr) =>
          row.map((input, dc) => ({
            row: selection.active.row + dr,
            col: selection.active.col + dc,
            input,
          })),
        );
        const inside = edits.filter((e) => e.row < bounds.rows && e.col < bounds.cols);
        if (inside.length < edits.length)
          setNotice('Some pasted cells were outside the sheet and were left out.');
        void apply(() => engine.setCells(sheetId, inside));
        return;
      }
    }
  };

  const onToolbar = (action: ToolbarAction) => {
    if (!sheetId) return;
    const { rows, cols } = areaSize(area);
    const run = {
      undo: () => engine.undo(),
      redo: () => engine.redo(),
      'insert-row-above': () => engine.insertRows(sheetId, area.row0, rows),
      'insert-row-below': () => engine.insertRows(sheetId, area.row1 + 1, rows),
      'delete-rows': () => engine.deleteRows(sheetId, area.row0, rows),
      'insert-col-left': () => engine.insertCols(sheetId, area.col0, cols),
      'insert-col-right': () => engine.insertCols(sheetId, area.col1 + 1, cols),
      'delete-cols': () => engine.deleteCols(sheetId, area.col0, cols),
    }[action];
    void apply(run, clampSelection);
  };

  const setFreeze = (next: Frozen) => {
    if (!sheetId) return;
    setFrozen(next);
    try {
      localStorage.setItem(frozenKey(workbookId, sheetId), JSON.stringify(next));
    } catch {
      // Not remembered without storage; still applied for now.
    }
  };

  /* Scenarios ------------------------------------------------------------- */

  /** After the working tree is replaced, keep the current sheet if it still exists. */
  const afterSwitch = (next: WorkbookState) => {
    if (!next.sheets.some((s) => s.id === sheetId)) setSheetId(next.sheets[0]?.id ?? null);
    else clampSelection(next);
    setEditing(null);
  };

  const switchTo = async (name: string, options: { discard?: boolean } = {}) => {
    setNotice(null);
    try {
      const next = await engine.switchBranch(name, options);
      setState(next);
      afterSwitch(next);
      await reload(next);
      setReturnTo(null);
      setNotice(`Switched to the scenario ${name}.`);
    } catch (error) {
      if ((error as { code?: string }).code === 'DIRTY_WORKING_TREE')
        setSwitchPrompt({ kind: 'switch', name });
      else setNotice(describe(error));
    }
  };

  const viewVersion = async (hash: string, options: { discard?: boolean } = {}) => {
    setNotice(null);
    const from = state?.head.kind === 'branch' ? state.head.name : returnTo;
    try {
      const next = await engine.viewCommit(hash, options);
      setState(next);
      afterSwitch(next);
      await reload(next);
      setReturnTo(from);
      setNotice(`Showing version ${hash.slice(0, 8)}. It is read-only.`);
    } catch (error) {
      if ((error as { code?: string }).code === 'DIRTY_WORKING_TREE')
        setSwitchPrompt({ kind: 'view', hash });
      else setNotice(describe(error));
    }
  };

  /** Carries out what was waiting on the unsaved-changes question. */
  const runPending = (
    pending: NonNullable<typeof switchPrompt>,
    options: { discard?: boolean } = {},
  ) => {
    switch (pending.kind) {
      case 'switch':
        void switchTo(pending.name, options);
        return;
      case 'view':
        void viewVersion(pending.hash, options);
        return;
      case 'merge':
      case 'revert': {
        const open = () =>
          pending.kind === 'merge' ? setMerging(pending.name) : setReverting(pending.hash);
        if (options.discard)
          void apply(() => engine.discardChanges(), afterSwitch).then((r) => r && open());
        else open();
        return;
      }
    }
  };

  /** Undoing a version, like merging, works on saved versions. */
  const startUndo = (hash: string) => {
    setNotice(null);
    setPanel(null);
    setComparingScenarios(false);
    if (state?.dirty) setSwitchPrompt({ kind: 'revert', hash });
    else setReverting(hash);
  };

  const restoreScenario = async (name: string, as?: string): Promise<boolean> => {
    const result = await apply(() => engine.restoreScenario(name, as));
    if (result) setNotice(`Brought back the scenario ${as ?? name}.`);
    return result !== null;
  };

  const recoverDiscarded = async (id: string): Promise<boolean> => {
    const result = await apply(() => engine.recoverDiscarded(id));
    if (result)
      setNotice(
        'Brought back the discarded changes. They are unsaved; save a version to keep them.',
      );
    return result !== null;
  };

  /** Merging a proposal: go to its target scenario, then open the merge screen for it. */
  const mergeProposal = async (p: {
    id: string;
    number: number;
    title: string;
    source: string;
    target: string;
  }) => {
    setNotice(null);
    if (state?.dirty) {
      setNotice('Save or discard your unsaved changes before merging.');
      return;
    }
    if (state?.head.kind !== 'branch' || state.head.name !== p.target) {
      try {
        const next = await engine.switchBranch(p.target);
        setState(next);
        afterSwitch(next);
        await reload(next);
      } catch (error) {
        setNotice(describe(error));
        return;
      }
    }
    setProposalsOpen(false);
    setMergingProposal({ id: p.id, number: p.number, title: p.title });
    setMerging(p.source);
  };

  /** Merging needs everything saved as a version first. */
  const startMerge = (name: string) => {
    setNotice(null);
    setComparingScenarios(false);
    if (state?.dirty) setSwitchPrompt({ kind: 'merge', name });
    else setMerging(name);
  };

  const createScenario = async (name: string): Promise<boolean> => {
    const result = await apply(() => engine.createBranch(name), afterSwitch);
    if (result) setNotice(`Created the scenario ${name.trim()}. You are now working in it.`);
    return result !== null;
  };

  const renameScenario = async (from: string, to: string): Promise<boolean> =>
    (await apply(() => engine.renameBranch(from, to))) !== null;

  const removeScenario = async (name: string, force: boolean) => {
    setNotice(null);
    try {
      const next = await engine.deleteBranch(name, { force });
      setState(next);
      setDeleteScenario(null);
      setNotice(`Deleted the scenario ${name}.`);
    } catch (error) {
      if ((error as { code?: string }).code === 'UNMERGED_BRANCH')
        setDeleteScenario({ name, unmerged: true });
      else {
        setDeleteScenario(null);
        setNotice(describe(error));
      }
    }
  };

  /* Compare ---------------------------------------------------------------- */

  const diffMarks = useMemo(() => {
    const marks = new Map<string, GridDiffMark>();
    const sheetDiff = compareView?.sheets.find((s) => s.sheetId === sheetId);
    if (!sheetDiff) return marks;
    for (const c of sheetDiff.impacted) {
      if (c.row === null || c.col === null) continue;
      marks.set(keyOf(c.row, c.col), {
        kind: 'impacted',
        description: `impacted, was ${c.before || 'blank'}`,
      });
    }
    for (const c of sheetDiff.edited) {
      if (c.row === null || c.col === null) continue;
      const was = c.beforeInput || 'empty';
      marks.set(keyOf(c.row, c.col), {
        kind: c.kind,
        description: `${DIFF_LEGEND[c.kind].label.toLowerCase()}, was ${was}`,
      });
    }
    return marks;
  }, [compareView, sheetId]);

  const goToCell = useCallback(
    (target: string, row: number, col: number) => {
      if (target !== sheetId) {
        pendingSelect.current = { row, col };
        setSheetId(target);
      } else {
        setSelection(selectionAt({ row, col }));
      }
      grid.current?.focus();
    },
    [sheetId],
  );

  /* Status ---------------------------------------------------------------- */

  const stats = useMemo(() => {
    const numbers: number[] = [];
    let filled = 0;
    for (let r = area.row0; r <= area.row1; r++) {
      for (let c = area.col0; c <= area.col1; c++) {
        const cell = cells.get(keyOf(r, c));
        if (!cell) continue;
        filled++;
        if (typeof cell.value === 'number') numbers.push(cell.value);
      }
    }
    if (numbers.length < 2) return null;
    const sum = numbers.reduce((a, b) => a + b, 0);
    return { sum, average: sum / numbers.length, count: filled };
  }, [area.row0, area.row1, area.col0, area.col1, cells]);

  /* Render ---------------------------------------------------------------- */

  if (loadError) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-10">
        <h1 className="text-xl font-semibold">This workbook could not be opened</h1>
        <p style={{ color: 'var(--muted)' }}>{loadError}</p>
        <Link href="/" className="btn">
          Back to workbooks
        </Link>
      </main>
    );
  }
  if (!state || !sheet || !sheetId) {
    return (
      <main className="p-10" aria-busy="true">
        Opening the workbook…
      </main>
    );
  }

  const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const { rows: selRows, cols: selCols } = areaSize(area);

  return (
    <div className="flex h-screen flex-col">
      <header
        className="flex flex-wrap items-center gap-3 border-b px-3 py-2"
        style={{ borderColor: 'var(--line)' }}
      >
        <Link href="/" className="btn" aria-label="Back to workbooks">
          ← Workbooks
        </Link>
        <h1 className="text-lg font-semibold">{state.name}</h1>
        <ScenarioMenu
          state={state}
          onSwitch={(name) => void switchTo(name)}
          onCreate={createScenario}
          onRename={renameScenario}
          onDelete={(name) => setDeleteScenario({ name, unmerged: false })}
          onMerge={startMerge}
          onRestore={restoreScenario}
          onRecoverDiscarded={recoverDiscarded}
        />
        <div className="ml-auto flex items-center gap-2">
          <SkinToggle compact />
          <button type="button" className="btn" onClick={() => setRulesOpen(true)}>
            Guard rules
          </button>
          <button type="button" className="btn" onClick={() => setAiSettingsOpen(true)}>
            AI settings
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={proposalsOpen}
            disabled={merging !== null || reverting !== null}
            onClick={() => {
              setComparingScenarios(false);
              setBisecting(false);
              setProposalsOpen(!proposalsOpen);
            }}
          >
            Proposals
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={comparingScenarios}
            disabled={merging !== null || reverting !== null}
            onClick={() => {
              setBisecting(false);
              setComparingScenarios(!comparingScenarios);
            }}
          >
            Compare scenarios
          </button>
          <button
            type="button"
            className="btn"
            aria-expanded={panel === 'compare'}
            aria-controls="compare-panel"
            data-tour="compare"
            onClick={() => setPanel(panel === 'compare' ? null : 'compare')}
          >
            Compare (diff)
          </button>
          <button
            type="button"
            className="btn"
            aria-expanded={panel === 'cell'}
            aria-controls="cell-history-panel"
            onClick={() => setPanel(panel === 'cell' ? null : 'cell')}
          >
            Cell history (blame)
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={bisecting}
            disabled={merging !== null || reverting !== null}
            onClick={() => {
              setComparingScenarios(false);
              setProposalsOpen(false);
              setBisecting(!bisecting);
            }}
          >
            Find what broke it (bisect)
          </button>
          <button
            type="button"
            className="btn"
            aria-expanded={panel === 'history'}
            aria-controls="history-panel"
            onClick={() => setPanel(panel === 'history' ? null : 'history')}
          >
            History
          </button>
          <button
            type="button"
            className="btn"
            disabled={!state.dirty || readOnly}
            onClick={() => setConfirmDiscard(true)}
          >
            Discard changes
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!state.dirty || readOnly}
            title="Save version (Ctrl/⌘+S)"
            data-tour="save"
            onClick={() => setSaving({})}
          >
            Save version (commit)
          </button>
        </div>
      </header>

      <EditorSpooks saved={savedCount} />
      <GuidedTour enabled={state.name.endsWith('(sample)')} />

      {readOnly && (
        <div
          role="status"
          className="flex items-center gap-3 border-b px-3 py-2 text-sm"
          style={{ borderColor: 'var(--line)', background: 'var(--accent-soft)' }}
        >
          You are looking at an old version ({state.headCommit.slice(0, 8)}). It is read-only.
          <button type="button" className="btn" onClick={() => void switchTo(backTarget)}>
            Back to {backTarget}
          </button>
        </div>
      )}

      {report && (
        <ImportReportPanel
          report={report}
          onDismiss={() => {
            sessionStorage.removeItem(`verity:import-report:${workbookId}`);
            setReport(null);
          }}
        />
      )}

      {!merging && !reverting && !comparingScenarios && !bisecting && !proposalsOpen && (
        <Toolbar
          canUndo={state.canUndo}
          canRedo={state.canRedo}
          readOnly={readOnly}
          rowsLabel={selRows > 1 ? `${selRows} rows` : 'row'}
          colsLabel={selCols > 1 ? `${selCols} columns` : 'column'}
          frozen={frozen}
          freezeAtCursor={{ rows: selection.active.row, cols: selection.active.col }}
          onAction={onToolbar}
          onFormat={(format) => void apply(() => engine.formatCells(sheetId, area, format))}
          onFreeze={setFreeze}
        />
      )}

      {!merging && !reverting && !comparingScenarios && !bisecting && !proposalsOpen && (
        <FormulaBar
          address={areaLabel(area)}
          input={activeCell?.input ?? ''}
          editingText={editing ? editing.text : null}
          readOnly={readOnly}
          error={formulaError}
          onGoTo={(pos) => {
            const clamped = {
              row: Math.min(pos.row, bounds.rows - 1),
              col: Math.min(pos.col, bounds.cols - 1),
            };
            setSelection(selectionAt(clamped));
            grid.current?.focus();
          }}
          onStartEdit={(text) => startEdit(text, 'bar')}
          onEditTextChange={(text) =>
            setEditing((e) => (e ? { ...e, text } : { pos: selection.active, text, source: 'bar' }))
          }
          onCommit={() => void commitEdit({ key: 'Enter', shift: false })}
          onCancel={cancelEdit}
        />
      )}

      {proposalsOpen && !merging && !reverting && (
        <ProposalsScreen
          state={state}
          onClose={() => {
            setProposalsOpen(false);
            grid.current?.focus();
          }}
          onGoTo={(target, row, col) => {
            setProposalsOpen(false);
            goToCell(target, row, col);
          }}
          onMerge={(p) => void mergeProposal(p)}
        />
      )}
      {bisecting && !merging && !reverting && (
        <BisectScreen
          state={state}
          initialCell={`${sheet.name}!${addressOf(selection.active)}`}
          onClose={() => {
            setBisecting(false);
            grid.current?.focus();
          }}
          onOpenVersion={(hash) => {
            setBisecting(false);
            void viewVersion(hash);
          }}
          onUndo={(hash) => {
            setBisecting(false);
            startUndo(hash);
          }}
          onShowCell={(target, row, col) => {
            setBisecting(false);
            goToCell(target, row, col);
            setPanel('cell');
          }}
        />
      )}
      {comparingScenarios && !merging && !reverting && (
        <ScenarioCompareScreen
          state={state}
          sheetId={sheetId}
          onClose={() => {
            setComparingScenarios(false);
            grid.current?.focus();
          }}
        />
      )}
      {reverting && (
        <RevertScreen
          state={state}
          hash={reverting}
          onCancel={() => {
            setReverting(null);
            grid.current?.focus();
          }}
          onDone={(next, summary) => {
            setReverting(null);
            setState(next);
            afterSwitch(next);
            void reload(next);
            setNotice(summary);
          }}
        />
      )}
      {merging && (
        <MergeScreen
          state={state}
          theirs={merging}
          proposal={mergingProposal}
          onCancel={() => {
            setMerging(null);
            setMergingProposal(null);
            grid.current?.focus();
          }}
          onMerged={(next, summary) => {
            setMerging(null);
            setMergingProposal(null);
            setState(next);
            afterSwitch(next);
            void reload(next);
            setNotice(summary);
          }}
        />
      )}
      <div
        className="flex min-h-0 flex-1"
        hidden={
          merging !== null || reverting !== null || comparingScenarios || bisecting || proposalsOpen
        }
      >
        <div className="min-w-0 flex-1">
          <Grid
            ref={grid}
            label={`Sheet ${sheet.name}`}
            rowCount={sheet.rowCount}
            colCount={sheet.colCount}
            cells={cells}
            selection={selection}
            editing={editing}
            frozen={frozen}
            readOnly={readOnly}
            diff={panel === 'compare' && highlight ? diffMarks : undefined}
            onSelectionChange={(next) => {
              setSelection(next);
              setFormulaError(null);
            }}
            onStartEdit={(text) => startEdit(text)}
            onEditTextChange={(text) => setEditing((e) => (e ? { ...e, text } : e))}
            onCommitEdit={(move) => void commitEdit(move)}
            onCancelEdit={cancelEdit}
            onCommand={onCommand}
            onViewportChange={onViewportChange}
          />
        </div>
        {panel === 'history' && (
          <HistoryPanel
            state={state}
            onOpenVersion={(hash) => void viewVersion(hash)}
            onUndo={startUndo}
            onCompare={(hash) => {
              setCompareBase({ kind: 'commit', hash });
              setPanel('compare');
            }}
            onBack={() => void switchTo(backTarget)}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === 'cell' && (
          <CellHistoryPanel
            state={state}
            sheetId={sheetId}
            row={selection.active.row}
            col={selection.active.col}
            onOpenVersion={(hash) => void viewVersion(hash)}
            onUndo={startUndo}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === 'compare' && (
          <ComparePanel
            state={state}
            base={compareBase}
            highlight={highlight}
            onBaseChange={setCompareBase}
            onHighlightChange={setHighlight}
            onResult={setCompareView}
            onGoTo={goToCell}
            onClose={() => setPanel(null)}
          />
        )}
      </div>

      {!merging && !reverting && !comparingScenarios && !bisecting && !proposalsOpen && (
        <SheetTabs
          sheets={state.sheets}
          activeId={sheetId}
          readOnly={readOnly}
          onSelect={setSheetId}
          onAdd={() =>
            void apply(
              () => engine.addSheet(),
              (next) => setSheetId(next.sheets[next.sheets.length - 1]!.id),
            )
          }
          onRename={(id, name) => void apply(() => engine.renameSheet(id, name))}
          onDelete={(id) => setConfirmDelete(id)}
        />
      )}

      <footer
        className="flex flex-wrap items-center gap-4 border-t px-3 py-1 text-sm"
        style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}
      >
        <span data-testid="save-status">
          {state.saveError
            ? `Could not save: ${state.saveError.message}`
            : state.dirty
              ? 'Unsaved changes (kept in this browser)'
              : 'All changes saved as a version'}
        </span>
        {stats && (
          <span className="font-figures" data-testid="selection-stats">
            Sum {fmt(stats.sum)} · Average {fmt(stats.average)} · Count {stats.count}
          </span>
        )}
        <span role="status" aria-live="polite" className="ml-auto">
          {notice}
        </span>
      </footer>

      <AiSettingsDialog open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
      <GuardRulesDialog
        open={rulesOpen}
        version={state}
        suggestedRange={`${sheet.name}!${areaLabel(area)}`}
        onClose={() => {
          setRulesOpen(false);
          grid.current?.focus();
        }}
        onGoTo={goToCell}
        onOpenVersion={(hash) => void viewVersion(hash)}
        onUndo={startUndo}
      />
      <SaveVersionDialog
        open={saving !== null}
        scenario={state.head.kind === 'branch' ? state.head.name : ''}
        onCancel={() => {
          setSaving(null);
          grid.current?.focus();
        }}
        onSaved={({ commit, message }) => {
          const then = saving?.then;
          setSaving(null);
          void engine.getState().then((next) => {
            setState(next);
            setNotice(`Saved version “${message}” (${commit.slice(0, 8)}).`);
            setSavedCount((n) => n + 1);
            then?.();
          });
          grid.current?.focus();
        }}
      />

      <Dialog
        open={confirmDiscard}
        title="Discard unsaved changes?"
        confirmLabel="Discard changes"
        danger
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          void apply(() => engine.discardChanges(), afterSwitch).then(
            (r) => r && setNotice('Unsaved changes were discarded.'),
          );
        }}
      >
        Everything since the last saved version goes back to how it was. Discarded work can still be
        recovered for 30 days.
      </Dialog>

      <Dialog
        open={switchPrompt !== null}
        title="You have unsaved changes"
        confirmLabel="Save version first"
        secondary={{
          label:
            switchPrompt?.kind === 'view'
              ? 'Discard and open'
              : switchPrompt?.kind === 'merge'
                ? 'Discard and merge'
                : switchPrompt?.kind === 'revert'
                  ? 'Discard and undo'
                  : 'Discard and switch',
          danger: true,
          onClick: () => {
            const pending = switchPrompt;
            setSwitchPrompt(null);
            if (pending) runPending(pending, { discard: true });
          },
        }}
        onCancel={() => setSwitchPrompt(null)}
        onConfirm={() => {
          const pending = switchPrompt;
          setSwitchPrompt(null);
          if (pending) setSaving({ then: () => runPending(pending) });
        }}
      >
        {switchPrompt?.kind === 'view' ? (
          <>Opening an old version replaces what is on screen.</>
        ) : switchPrompt?.kind === 'revert' ? (
          <>Undoing a version works on saved versions only.</>
        ) : switchPrompt?.kind === 'merge' ? (
          <>
            Merging <strong>{switchPrompt.name}</strong> works on saved versions only.
          </>
        ) : (
          <>
            Switching to the scenario <strong>{switchPrompt?.name}</strong> replaces what is on
            screen.
          </>
        )}{' '}
        Save your changes as a version first, or discard them.
      </Dialog>

      <Dialog
        open={deleteScenario !== null}
        title={
          deleteScenario?.unmerged ? 'This scenario has work nowhere else' : 'Delete this scenario?'
        }
        confirmLabel={deleteScenario?.unmerged ? 'Delete anyway' : 'Delete scenario'}
        danger
        onCancel={() => setDeleteScenario(null)}
        onConfirm={() => {
          if (deleteScenario) void removeScenario(deleteScenario.name, deleteScenario.unmerged);
        }}
      >
        {deleteScenario?.unmerged ? (
          <>
            <strong>{deleteScenario.name}</strong> has saved versions that are not in any other
            scenario. Deleting it hides them; they can be recovered for 30 days.
          </>
        ) : (
          <>
            The scenario <strong>{deleteScenario?.name}</strong> will be removed. Its versions stay
            wherever they were merged.
          </>
        )}
      </Dialog>

      <Dialog
        open={confirmDelete !== null}
        title="Delete this sheet?"
        confirmLabel="Delete sheet"
        danger
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          const id = confirmDelete;
          setConfirmDelete(null);
          if (!id) return;
          void apply(
            () => engine.deleteSheet(id),
            (next) => setSheetId(next.sheets[0]!.id),
          );
        }}
      >
        The sheet &ldquo;{state.sheets.find((s) => s.id === confirmDelete)?.name}&rdquo; and
        everything on it will be removed. You can bring it back with Undo.
      </Dialog>
    </div>
  );
}
