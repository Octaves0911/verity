import {
  assessChange,
  buildDependencyGraph,
  getCellHash,
  getSnapshot,
  getTyped,
  loadSheet,
  cellInputText,
  createFormulaContext,
  formatValue,
  isCalcError,
  type CalcValue,
  type CellData,
  type Evaluation,
  type Hash,
  type ObjectStore,
  type SheetLayout,
} from '@verity/core';
import type { CompareView, DiffSheetView, RiskView } from './api';

/** Most cells listed per sheet and kind. */
export const COMPARE_LIST_LIMIT = 1000;

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

interface Locator {
  position(
    sheetId: string,
    rowId: string,
    colId: string,
  ): { row: number | null; col: number | null; address: string };
}

function locator(after: SheetLayout[], before: SheetLayout[]): Locator {
  const index = (layouts: SheetLayout[]) =>
    new Map(
      layouts.map((l) => [
        l.id,
        {
          rows: new Map(l.rows.map((id, i) => [id, i])),
          cols: new Map(l.cols.map((id, i) => [id, i])),
        },
      ]),
    );
  const now = index(after);
  const then = index(before);
  return {
    position(sheetId, rowId, colId) {
      const r = now.get(sheetId)?.rows.get(rowId);
      const c = now.get(sheetId)?.cols.get(colId);
      if (r !== undefined && c !== undefined)
        return { row: r, col: c, address: `${colLetters(c)}${r + 1}` };
      const r0 = then.get(sheetId)?.rows.get(rowId);
      const c0 = then.get(sheetId)?.cols.get(colId);
      const old = r0 !== undefined && c0 !== undefined ? `${colLetters(c0)}${r0 + 1}` : '?';
      return { row: null, col: null, address: `${old} (deleted)` };
    },
  };
}

/** Longest row label passed on. */
const LABEL_LIMIT = 48;

/**
 * What a cell is about: the nearest text to its left in the same row (a row label such as
 * "Runway (months)") and the nearest text above it in the same column (a header such as
 * "Cash at end").
 */
function labeller(layouts: SheetLayout[], ev: Evaluation) {
  const byId = new Map(
    layouts.map((l) => [
      l.id,
      {
        layout: l,
        rows: new Map(l.rows.map((id, i) => [id, i])),
        cols: new Map(l.cols.map((id, i) => [id, i])),
      },
    ]),
  );
  const text = (v: CalcValue): string | undefined => {
    if (typeof v !== 'string' || v.trim() === '') return undefined;
    const t = v.trim().replace(/\s+/g, ' ');
    return t.length > LABEL_LIMIT ? `${t.slice(0, LABEL_LIMIT - 1)}…` : t;
  };
  return (sheetId: string, rowId: string, colId: string): { label?: string; header?: string } => {
    const entry = byId.get(sheetId);
    const col = entry?.cols.get(colId);
    const row = entry?.rows.get(rowId);
    if (!entry || col === undefined || row === undefined) return {};
    const { layout } = entry;
    const out: { label?: string; header?: string } = {};
    for (let c = col - 1; c >= 0 && out.label === undefined; c--) {
      const t = text(ev.getValue(sheetId, rowId, layout.cols[c]!));
      if (t !== undefined) out.label = t;
    }
    for (let r = row - 1; r >= 0 && out.header === undefined; r--) {
      const t = text(ev.getValue(sheetId, layout.rows[r]!, colId));
      if (t !== undefined) out.header = t;
    }
    return out;
  };
}

const show = (value: CalcValue, cell: CellData | null) =>
  cell === null && value === null ? '' : formatValue(value, cell?.format);

/** Builds the plain-data review of the change from snapshot `before` to snapshot `after`. */
export function buildCompare(store: ObjectStore, before: Hash, after: Hash): CompareView {
  const a = assessChange(store, before, after);
  const where = locator(a.after.layouts, a.before.layouts);
  const labelAfter = labeller(a.after.layouts, a.after.evaluation);
  const labelBefore = labeller(a.before.layouts, a.before.evaluation);
  const label = (sheetId: string, rowId: string, colId: string) => {
    const now = labelAfter(sheetId, rowId, colId);
    return now.label !== undefined || now.header !== undefined
      ? now
      : labelBefore(sheetId, rowId, colId);
  };
  const value = (ev: Evaluation, sheetId: string, rowId: string, colId: string) =>
    ev.getValue(sheetId, rowId, colId);
  let truncated = false;
  const names = new Map([...a.before.layouts, ...a.after.layouts].map((l) => [l.id, l.name]));

  const sheets: DiffSheetView[] = [];
  const bySheet = new Map<string, DiffSheetView>();
  const sheetView = (sheetId: string): DiffSheetView => {
    let view = bySheet.get(sheetId);
    if (!view) {
      view = {
        sheetId,
        name: names.get(sheetId) ?? '',
        status: 'changed',
        renamedFrom: null,
        rowsInserted: 0,
        rowsDeleted: 0,
        rowsMoved: 0,
        colsInserted: 0,
        colsDeleted: 0,
        colsMoved: 0,
        edited: [],
        impacted: [],
      };
      bySheet.set(sheetId, view);
      sheets.push(view);
    }
    return view;
  };

  let edited = 0;
  for (const change of a.diff.sheets) {
    const view = sheetView(change.sheetId);
    if (change.kind !== 'modified') {
      view.status = change.kind;
      view.name = change.sheet.name;
      continue;
    }
    view.renamedFrom = change.name ? change.name.before : null;
    view.rowsInserted = change.rows?.inserted.length ?? 0;
    view.rowsDeleted = change.rows?.deleted.length ?? 0;
    view.rowsMoved = change.rows?.moved.length ?? 0;
    view.colsInserted = change.cols?.inserted.length ?? 0;
    view.colsDeleted = change.cols?.deleted.length ?? 0;
    view.colsMoved = change.cols?.moved.length ?? 0;
    const ctxBefore = createFormulaContext(a.before.layouts, change.sheetId);
    const ctxAfter = createFormulaContext(a.after.layouts, change.sheetId);
    for (const cell of change.cells) {
      if (cell.structural) continue;
      edited++;
      if (view.edited.length >= COMPARE_LIST_LIMIT) {
        truncated = true;
        continue;
      }
      const pos = where.position(change.sheetId, cell.rowId, cell.colId);
      const was = value(a.before.evaluation, change.sheetId, cell.rowId, cell.colId);
      const now = value(a.after.evaluation, change.sheetId, cell.rowId, cell.colId);
      const delta = typeof was === 'number' && typeof now === 'number' ? now - was : null;
      view.edited.push({
        kind: cell.kind,
        ...pos,
        before: show(was, cell.before),
        after: show(now, cell.after),
        beforeInput: cell.before ? cellInputText(cell.before, ctxBefore) : '',
        afterInput: cell.after ? cellInputText(cell.after, ctxAfter) : '',
        formula: cell.fields.formula,
        delta,
        percent: delta !== null && was !== 0 ? delta / Math.abs(was as number) : null,
        depth: 0,
        ...label(change.sheetId, cell.rowId, cell.colId),
      });
    }
  }
  for (const view of sheets)
    view.edited.sort(
      (x, y) => (x.row ?? Infinity) - (y.row ?? Infinity) || (x.col ?? 0) - (y.col ?? 0),
    );

  // The number format of a cell in a snapshot, so values read the way the grid shows them.
  const formatIn = (snapshot: Hash) => {
    const snap = getSnapshot(store, snapshot);
    return (sheetId: string, rowId: string, colId: string): string | undefined => {
      const sheetHash = snap.sheets[sheetId];
      if (sheetHash === undefined) return undefined;
      const hash = getCellHash(store, loadSheet(store, sheetHash).buckets, rowId, colId);
      return hash === undefined ? undefined : getTyped(store, hash, 'cell').format;
    };
  };
  const formatBefore = formatIn(before);
  const formatAfter = formatIn(after);
  const showCalc = (v: CalcValue, format: string | undefined) =>
    isCalcError(v) ? v.error : formatValue(v, format);

  // Key results: calculated cells that no other formula uses.
  const graph = a.semantic.changes.some((c) => !c.edited)
    ? buildDependencyGraph(store, after)
    : null;
  let impacted = 0;
  for (const change of a.semantic.changes) {
    if (change.edited) continue;
    impacted++;
    const view = sheetView(change.sheetId);
    if (view.impacted.length >= COMPARE_LIST_LIMIT) {
      truncated = true;
      continue;
    }
    const pos = where.position(change.sheetId, change.rowId, change.colId);
    view.impacted.push({
      kind: 'impacted',
      ...pos,
      before: showCalc(change.before, formatBefore(change.sheetId, change.rowId, change.colId)),
      after: showCalc(change.after, formatAfter(change.sheetId, change.rowId, change.colId)),
      delta: change.delta,
      percent: change.percent,
      depth: change.depth,
      isOutput: graph
        ? graph.directDependents({ sheet: change.sheetId, row: change.rowId, col: change.colId })
            .length === 0
        : false,
      ...label(change.sheetId, change.rowId, change.colId),
    });
  }

  const risks: RiskView[] = a.risks.map((r) => ({
    id: r.id,
    rule: r.rule,
    severity: r.severity,
    sheetId: r.sheetId,
    sheetName: names.get(r.sheetId) ?? '',
    ...where.position(r.sheetId, r.rowId, r.colId),
    message: r.message,
  }));

  const order = new Map(a.after.layouts.map((l, i) => [l.id, i]));
  sheets.sort(
    (x, y) =>
      (order.get(x.sheetId) ?? 1e9) - (order.get(y.sheetId) ?? 1e9) || x.name.localeCompare(y.name),
  );
  return {
    sheets: sheets.filter(
      (s) =>
        s.status !== 'changed' ||
        s.edited.length ||
        s.impacted.length ||
        s.renamedFrom ||
        s.rowsInserted + s.rowsDeleted + s.rowsMoved + s.colsInserted + s.colsDeleted + s.colsMoved,
    ),
    risks,
    counts: {
      edited,
      impacted,
      sheetsChanged: a.diff.sheets.length,
      namedRanges: a.diff.namedRanges.length,
    },
    truncated,
    volatileSkipped: a.semantic.volatileSkipped,
  };
}
