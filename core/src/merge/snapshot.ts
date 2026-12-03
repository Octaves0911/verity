import type { Json } from '../canonical';
import { cellEntries, getCellHash } from '../cells';
import { collectTargets, findDanglingTargets, formulaFromJson } from '../formula/refs';
import { createFormulaContext, type SheetLayout } from '../formula/types';
import { getTyped, type ObjectStore } from '../store';
import { loadSheet, putSheet, type Sheet } from '../sheets';
import type { CellData, Hash, SheetId, SnapshotObject } from '../types';
import { setCell, toCellData } from '../workbook';
import { mergeAxis } from './axis';
import {
  createMergeContext,
  declareConflict,
  present,
  sameJson,
  threeWay,
  type MergeContext,
} from './context';
import { mergeSheets } from './sheet';
import {
  MergeError,
  type MergeResult,
  type MergeWarning,
  type Resolution,
  type Resolutions,
  type Side,
} from './types';

function layoutsOf(store: ObjectStore, snapshot: SnapshotObject): SheetLayout[] {
  return snapshot.sheetOrder.map((id) => {
    const sheet = loadSheet(store, snapshot.sheets[id]!);
    return { id: sheet.id, name: sheet.name, rows: sheet.rows, cols: sheet.cols };
  });
}

function mergeRecord(
  ctx: MergeContext,
  scope: 'named-range' | 'setting',
  base: Record<string, Json>,
  ours: Record<string, Json>,
  theirs: Record<string, Json>,
): Record<string, Json> {
  const out: Record<string, Json> = {};
  const keys = new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)]);
  for (const key of [...keys].sort()) {
    const has = (r: Record<string, Json>) => Object.prototype.hasOwnProperty.call(r, key);
    const [b, o, t] = [base, ours, theirs].map((r) => (has(r) ? r[key] : undefined)) as Array<
      Json | undefined
    >;
    const pick = threeWay(b, o, t, sameJson);
    let value: Json | undefined;
    if (!pick.conflict) {
      value = pick.value;
    } else {
      const resolution: Resolution | null = declareConflict(ctx, `value:${scope}::${key}`, {
        kind: 'value',
        scope,
        sheetId: null,
        key,
        base: present(b),
        ours: present(o),
        theirs: present(t),
      });
      if (resolution === null || resolution.choice === 'ours') value = o;
      else if (resolution.choice === 'theirs') value = t;
      else if (resolution.choice === 'base') value = b;
      else if (resolution.choice === 'custom') value = resolution.value;
      else throw new MergeError(`"${resolution.choice}" cannot settle a value conflict`);
    }
    if (value !== undefined)
      Object.defineProperty(out, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
  }
  return out;
}

/**
 * Three-way merge of two snapshots against their common ancestor.
 *
 * Non-overlapping changes combine automatically. Everything that cannot be combined safely is
 * returned as a conflict and, until a resolution is supplied for it, settled in favor of "ours" in
 * the returned snapshot. Pass `resolutions` (keyed by conflict ID) to settle conflicts; call
 * again with more resolutions until `unresolved` is 0.
 *
 * The result does not depend on which side is "ours" (apart from how unresolved conflicts are
 * provisionally settled), and does not use timestamps.
 */
export function mergeSnapshots(
  store: ObjectStore,
  base: Hash,
  ours: Hash,
  theirs: Hash,
  resolutions: Resolutions = {},
): MergeResult {
  const done = (snapshot: Hash): MergeResult => ({
    snapshot,
    conflicts: [],
    unresolved: 0,
    warnings: [],
    staleResolutions: Object.keys(resolutions).sort(),
  });
  // Nothing to combine when a side did not change, or both sides made the same change.
  if (ours === theirs) return done(ours);
  if (base === ours) return done(theirs);
  if (base === theirs) return done(ours);

  const ctx = createMergeContext(store, resolutions);
  const b = getTyped(store, base, 'snapshot');
  const o = getTyped(store, ours, 'snapshot');
  const t = getTyped(store, theirs, 'snapshot');

  /* Sheets */
  const sheets: Record<SheetId, Hash> = {};
  const removedSheets = new Set<SheetId>();
  const sheetIds = new Set([...b.sheetOrder, ...o.sheetOrder, ...t.sheetOrder]);
  for (const id of [...sheetIds].sort()) {
    const [bh, oh, th] = [b.sheets[id], o.sheets[id], t.sheets[id]];
    const take = (hash: Hash | undefined) => {
      if (hash === undefined) removedSheets.add(id);
      else sheets[id] = hash;
    };
    if (oh === th) take(oh);
    else if (oh === bh) take(th);
    else if (th === bh) take(oh);
    else if (bh === undefined) {
      const resolution = declareConflict(ctx, `sheet-add-add:${id}`, {
        kind: 'sheet-add-add',
        sheetId: id,
      });
      take(resolution?.choice === 'theirs' ? th : oh);
    } else if (oh === undefined || th === undefined) {
      const deletedBy: Side = oh === undefined ? 'ours' : 'theirs';
      const resolution = declareConflict(ctx, `sheet-edit-delete:${id}`, {
        kind: 'sheet-edit-delete',
        sheetId: id,
        deletedBy,
      });
      // Unresolved: settle like "ours" (delete if we deleted it, keep it if we edited it).
      let keep = deletedBy === 'theirs';
      if (resolution?.choice === 'keep') keep = true;
      else if (resolution?.choice === 'delete') keep = false;
      else if (resolution?.choice === 'theirs') keep = deletedBy === 'ours';
      else if (resolution?.choice === 'ours') keep = deletedBy === 'theirs';
      take(keep ? (oh ?? th) : undefined);
    } else {
      sheets[id] = putSheet(
        store,
        mergeSheets(ctx, loadSheet(store, bh!), loadSheet(store, oh), loadSheet(store, th)),
      );
    }
  }

  const sheetOrder = mergeAxis(
    ctx,
    'sheet',
    null,
    b.sheetOrder,
    o.sheetOrder,
    t.sheetOrder,
    removedSheets,
  );
  const expected = Object.keys(sheets).sort();
  if (
    sheetOrder.length !== expected.length ||
    [...sheetOrder].sort().some((id, i) => id !== expected[i])
  ) {
    throw new MergeError('Internal error: merged sheet list does not match the merged sheets');
  }

  const namedRanges = mergeRecord(ctx, 'named-range', b.namedRanges, o.namedRanges, t.namedRanges);
  const settings = mergeRecord(ctx, 'setting', b.settings, o.settings, t.settings);

  let merged = store.put({ type: 'snapshot', sheetOrder, sheets, namedRanges, settings });

  /* Formulas a side edited that point at something the other side deleted */
  const mergedSnapshot = getTyped(store, merged, 'snapshot');
  const layouts = {
    merged: layoutsOf(store, mergedSnapshot),
    ours: layoutsOf(store, o),
    theirs: layoutsOf(store, t),
  };
  const danglingConflictIds = new Set<string>();
  for (const candidate of ctx.candidates) {
    const sheet = loadSheet(store, mergedSnapshot.sheets[candidate.sheetId]!);
    const hash = getCellHash(store, sheet.buckets, candidate.rowId, candidate.colId);
    if (hash === undefined) continue;
    const cell = toCellData(getTyped(store, hash, 'cell'));
    if (cell.formula === undefined) continue;
    let ast;
    try {
      ast = formulaFromJson(cell.formula);
    } catch {
      continue;
    }
    const inMerged = createFormulaContext(layouts.merged, candidate.sheetId);
    const inAuthor = createFormulaContext(layouts[candidate.author], candidate.sheetId);
    const author = new Set(
      findDanglingTargets(ast, inAuthor).map((x) => `${x.sheet}|${x.row}|${x.col}`),
    );
    // Targets the author could still see but the merged workbook no longer has.
    const targets = findDanglingTargets(ast, inMerged).filter(
      (x) => !author.has(`${x.sheet}|${x.row}|${x.col}`),
    );
    if (targets.length === 0) continue;

    const id = `dangling-reference:${candidate.sheetId}:${candidate.rowId}:${candidate.colId}`;
    danglingConflictIds.add(id);
    const resolution = declareConflict(ctx, id, {
      kind: 'dangling-reference',
      sheetId: candidate.sheetId,
      rowId: candidate.rowId,
      colId: candidate.colId,
      authoredBy: candidate.author,
      cell,
      targets,
    });
    if (resolution?.choice === 'custom') {
      merged = setCell(
        store,
        merged,
        candidate.sheetId,
        candidate.rowId,
        candidate.colId,
        resolution.cell ?? null,
      );
    }
  }

  /* Warnings: formulas that the merge left pointing at something that no longer exists */
  const finalSnapshot = getTyped(store, merged, 'snapshot');
  const finalLayouts = layoutsOf(store, finalSnapshot);
  const warnings: MergeWarning[] = [];
  for (const sheetId of finalSnapshot.sheetOrder) {
    const sheet: Sheet = loadSheet(store, finalSnapshot.sheets[sheetId]!);
    const ctxFinal = createFormulaContext(finalLayouts, sheetId);
    const ctxOurs = createFormulaContext(layouts.ours, sheetId);
    const ctxTheirs = createFormulaContext(layouts.theirs, sheetId);
    for (const { rowId, colId, hash } of cellEntries(store, sheet.buckets)) {
      const cell: CellData = toCellData(getTyped(store, hash, 'cell'));
      if (cell.formula === undefined) continue;
      if (danglingConflictIds.has(`dangling-reference:${sheetId}:${rowId}:${colId}`)) continue;
      let ast;
      try {
        ast = formulaFromJson(cell.formula);
      } catch {
        continue;
      }
      if (collectTargets(ast, ctxFinal).length === 0) continue;
      const targets = findDanglingTargets(ast, ctxFinal);
      if (targets.length === 0) continue;
      // Already broken in both inputs: not something this merge did.
      const brokenInOurs = findDanglingTargets(ast, ctxOurs).length > 0;
      const brokenInTheirs = findDanglingTargets(ast, ctxTheirs).length > 0;
      if (brokenInOurs && brokenInTheirs) continue;
      warnings.push({ kind: 'dangling-reference', sheetId, rowId, colId, targets });
    }
  }
  warnings.sort((x, y) =>
    `${x.sheetId}|${x.rowId}|${x.colId}` < `${y.sheetId}|${y.rowId}|${y.colId}` ? -1 : 1,
  );

  const conflicts = [...ctx.conflicts].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return {
    snapshot: merged,
    conflicts,
    unresolved: conflicts.filter((c) => !c.resolved).length,
    warnings,
    staleResolutions: Object.keys(resolutions)
      .filter((id) => !ctx.usedResolutions.has(id))
      .sort(),
  };
}
