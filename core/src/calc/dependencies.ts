import { formulaFromJson, walkFormula } from '../formula/refs';
import { VOLATILE_FUNCTIONS } from './evaluate';
import type { CellRef, FormulaNode } from '../formula/types';
import { loadSheet } from '../sheets';
import { getTyped, type ObjectStore } from '../store';
import type { ColId, Hash, RowId, SheetId } from '../types';
import { cellEntries } from '../cells';
import { getSnapshot } from '../workbook';
import { parseNamedRange, type NamedRangeDef } from './named';

export interface CellAddr {
  sheet: SheetId;
  row: RowId;
  col: ColId;
}

/** What a formula points at: one cell, or a rectangle (corners as written, order not normalized). */
export type Reference =
  | ({ kind: 'cell' } & CellAddr)
  | { kind: 'range'; sheet: SheetId; from: CellRef; to: CellRef }
  /** Every row of the columns `from` to `to`. */
  | { kind: 'cols'; sheet: SheetId; from: ColId; to: ColId }
  /** Every column of the rows `from` to `to`. */
  | { kind: 'rows'; sheet: SheetId; from: RowId; to: RowId };

export const addrKey = (a: CellAddr): string => `${a.sheet}|${a.row}|${a.col}`;

interface Rect {
  sheet: SheetId;
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

interface FormulaEntry {
  addr: CellAddr;
  refs: Reference[];
  volatile: boolean;
}

interface SheetIndex {
  rows: readonly RowId[];
  cols: readonly ColId[];
  rowIndex: Map<RowId, number>;
  colIndex: Map<ColId, number>;
}

export interface Reached {
  addr: CellAddr;
  /** Number of formula hops from the starting cells (1 = a direct dependent or precedent). */
  depth: number;
}

/**
 * Who depends on whom, derived from the formulas in one snapshot.
 *
 * Built from the formula trees rather than read back from the calculation engine, so it is
 * deterministic and independent of the engine's internals. A formula depends on every cell it
 * references, including every cell inside a referenced range or named range.
 */
export class DependencyGraph {
  /** Cells that formulas reference one by one: referenced cell key -> formula cell keys. */
  private readonly byCell = new Map<string, Set<string>>();
  /** Ranges that formulas reference, with the formula that uses each. */
  private readonly ranges: Array<{ rect: Rect; formula: string }> = [];
  private readonly formulas = new Map<string, FormulaEntry>();

  constructor(
    private readonly sheets: Map<SheetId, SheetIndex>,
    entries: FormulaEntry[],
  ) {
    for (const entry of entries) {
      const formulaKey = addrKey(entry.addr);
      this.formulas.set(formulaKey, entry);
      for (const ref of entry.refs) {
        if (ref.kind === 'cell') {
          const key = addrKey(ref);
          let users = this.byCell.get(key);
          if (!users) this.byCell.set(key, (users = new Set()));
          users.add(formulaKey);
        } else {
          const rect = this.rectOf(ref);
          if (rect) this.ranges.push({ rect, formula: formulaKey });
        }
      }
    }
  }

  private rectOf(ref: Exclude<Reference, { kind: 'cell' }>): Rect | null {
    const sheet = this.sheets.get(ref.sheet);
    if (!sheet) return null;
    if (ref.kind === 'cols' || ref.kind === 'rows') {
      const index = ref.kind === 'cols' ? sheet.colIndex : sheet.rowIndex;
      const a = index.get(ref.from);
      const b = index.get(ref.to);
      if (a === undefined || b === undefined) return null;
      const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
      return ref.kind === 'cols'
        ? { sheet: ref.sheet, r0: 0, r1: sheet.rows.length - 1, c0: lo, c1: hi }
        : { sheet: ref.sheet, r0: lo, r1: hi, c0: 0, c1: sheet.cols.length - 1 };
    }
    const a = sheet.rowIndex.get(ref.from.row);
    const b = sheet.rowIndex.get(ref.to.row);
    const c = sheet.colIndex.get(ref.from.col);
    const d = sheet.colIndex.get(ref.to.col);
    if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
    return {
      sheet: ref.sheet,
      r0: Math.min(a, b),
      r1: Math.max(a, b),
      c0: Math.min(c, d),
      c1: Math.max(c, d),
    };
  }

  isFormulaCell(addr: CellAddr): boolean {
    return this.formulas.has(addrKey(addr));
  }

  /** Every cell that has a formula. */
  formulaCells(): CellAddr[] {
    return [...this.formulas.values()].map((e) => e.addr);
  }

  /** Formula cells that call a volatile function such as NOW() or RAND(). */
  volatileCells(): CellAddr[] {
    return [...this.formulas.values()].filter((e) => e.volatile).map((e) => e.addr);
  }

  /** What the formula in `addr` points at, as written (ranges stay ranges). Empty for non-formulas. */
  directPrecedents(addr: CellAddr): Reference[] {
    return this.formulas.get(addrKey(addr))?.refs ?? [];
  }

  /** Formula cells that use `addr` directly or through a range. Sorted for stable output. */
  directDependents(addr: CellAddr): CellAddr[] {
    const found = new Set<string>(this.byCell.get(addrKey(addr)) ?? []);
    const sheet = this.sheets.get(addr.sheet);
    const r = sheet?.rowIndex.get(addr.row);
    const c = sheet?.colIndex.get(addr.col);
    if (r !== undefined && c !== undefined) {
      for (const { rect, formula } of this.ranges) {
        if (
          rect.sheet === addr.sheet &&
          r >= rect.r0 &&
          r <= rect.r1 &&
          c >= rect.c0 &&
          c <= rect.c1
        ) {
          found.add(formula);
        }
      }
    }
    return [...found].sort().map((key) => this.formulas.get(key)!.addr);
  }

  /**
   * Everything that depends on `starts`, directly or through other formulas, with the shortest
   * number of hops. The starting cells are included only if something else depends on them.
   */
  dependentsOf(starts: CellAddr[], maxDepth = Infinity): Map<string, Reached> {
    const reached = new Map<string, Reached>();
    const seen = new Set(starts.map(addrKey));
    let frontier = starts;
    for (let depth = 1; frontier.length > 0 && depth <= maxDepth; depth++) {
      const next: CellAddr[] = [];
      for (const cell of frontier) {
        for (const dep of this.directDependents(cell)) {
          const key = addrKey(dep);
          if (seen.has(key)) continue;
          seen.add(key);
          reached.set(key, { addr: dep, depth });
          next.push(dep);
        }
      }
      frontier = next;
    }
    return reached;
  }

  /**
   * Cells that `start` depends on, directly or through other formulas. Ranges are expanded into
   * their cells, up to `limit` cells in total.
   */
  precedentsOf(
    start: CellAddr,
    options: { maxDepth?: number; limit?: number } = {},
  ): Map<string, Reached> {
    const maxDepth = options.maxDepth ?? Infinity;
    const limit = options.limit ?? 10_000;
    const reached = new Map<string, Reached>();
    const seen = new Set([addrKey(start)]);
    let frontier = [start];
    for (let depth = 1; frontier.length > 0 && depth <= maxDepth; depth++) {
      const next: CellAddr[] = [];
      for (const cell of frontier) {
        for (const ref of this.directPrecedents(cell)) {
          for (const target of this.expand(ref)) {
            const key = addrKey(target);
            if (seen.has(key)) continue;
            if (reached.size >= limit) return reached;
            seen.add(key);
            reached.set(key, { addr: target, depth });
            next.push(target);
          }
        }
      }
      frontier = next;
    }
    return reached;
  }

  private *expand(ref: Reference): Generator<CellAddr> {
    if (ref.kind === 'cell') {
      yield { sheet: ref.sheet, row: ref.row, col: ref.col };
      return;
    }
    const rect = this.rectOf(ref);
    const sheet = this.sheets.get(ref.sheet);
    if (!rect || !sheet) return;
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) {
        yield { sheet: ref.sheet, row: sheet.rows[r]!, col: sheet.cols[c]! };
      }
    }
  }
}

function referencesOf(
  ast: FormulaNode,
  currentSheet: SheetId,
  names: Map<string, NamedRangeDef>,
): { refs: Reference[]; functions: string[] } {
  const refs: Reference[] = [];
  const functions: string[] = [];
  walkFormula(ast, (node) => {
    if (node.t === 'ref') {
      refs.push({ kind: 'cell', sheet: node.sheet ?? currentSheet, row: node.row, col: node.col });
    } else if (node.t === 'range') {
      refs.push({ kind: 'range', sheet: node.sheet ?? currentSheet, from: node.from, to: node.to });
    } else if (node.t === 'cols' || node.t === 'rows') {
      refs.push({ kind: node.t, sheet: node.sheet ?? currentSheet, from: node.from, to: node.to });
    } else if (node.t === 'name') {
      const def = names.get(node.v.toLowerCase());
      if (def?.kind === 'range') {
        refs.push({ kind: 'range', sheet: def.sheet, from: def.from, to: def.to });
      }
    } else if (node.t === 'call') {
      functions.push(node.name);
    }
  });
  return { refs, functions };
}

/** Builds the dependency graph of a snapshot. Formulas that cannot be read are skipped. */
export function buildDependencyGraph(store: ObjectStore, snapshotHash: Hash): DependencyGraph {
  const snapshot = getSnapshot(store, snapshotHash);
  const sheets = new Map<SheetId, SheetIndex>();
  const sheetObjects = snapshot.sheetOrder.map((id) => loadSheet(store, snapshot.sheets[id]!));
  for (const sheet of sheetObjects) {
    sheets.set(sheet.id, {
      rows: sheet.rows,
      cols: sheet.cols,
      rowIndex: new Map(sheet.rows.map((id, i) => [id, i])),
      colIndex: new Map(sheet.cols.map((id, i) => [id, i])),
    });
  }

  const names = new Map<string, NamedRangeDef>();
  for (const [name, json] of Object.entries(snapshot.namedRanges)) {
    const def = parseNamedRange(json);
    if (def) names.set(name.toLowerCase(), def);
  }

  const entries: FormulaEntry[] = [];
  for (const sheet of sheetObjects) {
    for (const { rowId, colId, hash } of cellEntries(store, sheet.buckets)) {
      const cell = getTyped(store, hash, 'cell');
      if (cell.formula === undefined) continue;
      let ast: FormulaNode;
      try {
        ast = formulaFromJson(cell.formula);
      } catch {
        continue;
      }
      const { refs, functions } = referencesOf(ast, sheet.id, names);
      entries.push({
        addr: { sheet: sheet.id, row: rowId, col: colId },
        refs,
        volatile: functions.some((f) => VOLATILE_FUNCTIONS.has(f)),
      });
    }
  }
  return new DependencyGraph(sheets, entries);
}
