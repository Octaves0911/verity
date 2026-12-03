import {
  diffBuckets,
  dropColCells,
  dropRowCells,
  updateBuckets,
  type CellHashChange,
  type CellHashEdit,
} from '../cells';
import { getTyped } from '../store';
import type { Sheet } from '../sheets';
import type { CellData, ColId, Hash, RowId } from '../types';
import { cellKey, toCellData, toCellObject } from '../workbook';
import { mergeAxis } from './axis';
import { declareConflict, present, sameJson, threeWay, type MergeContext } from './context';
import { MergeError, type Resolution, type Side } from './types';

const CONFLICT = Symbol('conflict');

/**
 * Field-by-field merge of one cell that both sides changed. Value and formula travel together
 * (typing a value over a formula is one change); format and note merge on their own, so one side
 * can restyle a cell while the other edits its value. Returns CONFLICT if any field clashes or
 * if one side cleared the cell.
 */
export function mergeCellData(
  base: CellData | null,
  ours: CellData | null,
  theirs: CellData | null,
): CellData | typeof CONFLICT {
  if (ours === null || theirs === null) return CONFLICT;
  const b: CellData = base ?? { value: null };
  const content = (c: CellData) => ({ value: c.value, formula: c.formula });

  const pickContent = threeWay(content(b), content(ours), content(theirs), sameJson);
  const pickFormat = threeWay(b.format, ours.format, theirs.format, sameJson);
  const pickNote = threeWay(b.note, ours.note, theirs.note, sameJson);
  if (pickContent.conflict || pickFormat.conflict || pickNote.conflict) return CONFLICT;

  const merged: CellData = { value: pickContent.value.value ?? null };
  if (pickContent.value.formula !== undefined) merged.formula = pickContent.value.formula;
  if (pickFormat.value !== undefined) merged.format = pickFormat.value;
  if (pickNote.value !== undefined) merged.note = pickNote.value;
  return merged;
}

export { CONFLICT };

function deletedIds(base: readonly string[], other: readonly string[]): Set<string> {
  const keep = new Set(other);
  return new Set(base.filter((id) => !keep.has(id)));
}

function applyValueResolution<T>(
  resolution: Resolution | null,
  base: T,
  ours: T,
  theirs: T,
  fromCustom: (value: unknown) => T,
): T {
  if (resolution === null) return ours;
  switch (resolution.choice) {
    case 'ours':
      return ours;
    case 'theirs':
      return theirs;
    case 'base':
      return base;
    case 'custom':
      return fromCustom(resolution.value);
    default:
      throw new MergeError(`"${resolution.choice}" cannot be applied to a value`);
  }
}

/** Whether a row or column that one side deleted and the other edited should stay. */
function keepAfterEditDelete(resolution: Resolution | null, deletedBy: Side): boolean {
  // Unresolved conflicts are settled the way "ours" would have it.
  if (resolution === null) return deletedBy === 'theirs';
  switch (resolution.choice) {
    case 'keep':
      return true;
    case 'delete':
      return false;
    case 'ours':
      return deletedBy === 'theirs';
    case 'theirs':
      return deletedBy === 'ours';
    default:
      throw new MergeError(`"${resolution.choice}" cannot settle an edit-versus-delete conflict`);
  }
}

interface CellEntry {
  rowId: RowId;
  colId: ColId;
  base: Hash | undefined;
  ours: Hash | undefined;
  theirs: Hash | undefined;
  oursChanged: boolean;
  theirsChanged: boolean;
}

/** Three-way merge of one sheet that both sides changed. */
export function mergeSheets(ctx: MergeContext, base: Sheet, ours: Sheet, theirs: Sheet): Sheet {
  const { store } = ctx;
  const sheetId = base.id;

  /* Name */
  const nameChoice = threeWay(base.name, ours.name, theirs.name);
  let name: string;
  if (!nameChoice.conflict) {
    name = nameChoice.value;
  } else {
    const resolution = declareConflict(ctx, `value:sheet-name:${sheetId}:`, {
      kind: 'value',
      scope: 'sheet-name',
      sheetId,
      key: '',
      base: present(base.name),
      ours: present(ours.name),
      theirs: present(theirs.name),
    });
    name = applyValueResolution(resolution, base.name, ours.name, theirs.name, (value) => {
      if (typeof value !== 'string') throw new MergeError('A custom sheet name must be text');
      return value;
    });
  }

  /* What each side deleted and which cells each side changed */
  const deletedRows = {
    ours: deletedIds(base.rows, ours.rows),
    theirs: deletedIds(base.rows, theirs.rows),
  };
  const deletedCols = {
    ours: deletedIds(base.cols, ours.cols),
    theirs: deletedIds(base.cols, theirs.cols),
  };
  const changes = {
    ours: diffBuckets(store, base.buckets, ours.buckets),
    theirs: diffBuckets(store, base.buckets, theirs.buckets),
  };

  /* Rows and columns that one side deleted and the other edited */
  const keptRows = new Set<string>();
  const keptCols = new Set<string>();
  for (const deleter of ['ours', 'theirs'] as const) {
    const editor: Side = deleter === 'ours' ? 'theirs' : 'ours';
    const editedInRow = new Map<string, Array<{ rowId: RowId; colId: ColId }>>();
    const editedInCol = new Map<string, Array<{ rowId: RowId; colId: ColId }>>();
    for (const change of changes[editor]) {
      // Cells that vanished because the editor itself deleted their row or column are not edits.
      if (deletedRows[editor].has(change.rowId) || deletedCols[editor].has(change.colId)) continue;
      const cell = { rowId: change.rowId, colId: change.colId };
      if (deletedRows[deleter].has(change.rowId)) {
        editedInRow.set(change.rowId, [...(editedInRow.get(change.rowId) ?? []), cell]);
      }
      if (deletedCols[deleter].has(change.colId)) {
        editedInCol.set(change.colId, [...(editedInCol.get(change.colId) ?? []), cell]);
      }
    }
    for (const [axis, edited, kept] of [
      ['row', editedInRow, keptRows],
      ['col', editedInCol, keptCols],
    ] as const) {
      for (const axisId of [...edited.keys()].sort()) {
        const resolution = declareConflict(ctx, `axis-edit-delete:${sheetId}:${axis}:${axisId}`, {
          kind: 'axis-edit-delete',
          axis,
          sheetId,
          axisId,
          deletedBy: deleter,
          editedCells: edited
            .get(axisId)!
            .sort((x, y) => (cellKey(x.rowId, x.colId) < cellKey(y.rowId, y.colId) ? -1 : 1)),
        });
        if (keepAfterEditDelete(resolution, deleter)) kept.add(axisId);
      }
    }
  }

  const removedRows = new Set(
    [...deletedRows.ours, ...deletedRows.theirs].filter((id) => !keptRows.has(id)),
  );
  const removedCols = new Set(
    [...deletedCols.ours, ...deletedCols.theirs].filter((id) => !keptCols.has(id)),
  );

  const rows = mergeAxis(ctx, 'row', sheetId, base.rows, ours.rows, theirs.rows, removedRows);
  const cols = mergeAxis(ctx, 'col', sheetId, base.cols, ours.cols, theirs.cols, removedCols);

  /* Cells */
  const entries = new Map<string, CellEntry>();
  const collect = (side: Side, list: CellHashChange[]) => {
    for (const change of list) {
      const key = cellKey(change.rowId, change.colId);
      let entry = entries.get(key);
      if (!entry) {
        entry = {
          rowId: change.rowId,
          colId: change.colId,
          base: change.before,
          ours: change.before,
          theirs: change.before,
          oursChanged: false,
          theirsChanged: false,
        };
        entries.set(key, entry);
      }
      entry[side] = change.after;
      if (side === 'ours') entry.oursChanged = true;
      else entry.theirsChanged = true;
    }
  };
  collect('ours', changes.ours);
  collect('theirs', changes.theirs);

  const readCell = (hash: Hash | undefined): CellData | null =>
    hash === undefined ? null : toCellData(getTyped(store, hash, 'cell'));
  const putCell = (cell: CellData | null): Hash | undefined =>
    cell === null ? undefined : store.put(toCellObject(cell));

  const edits: CellHashEdit[] = [];
  for (const key of [...entries.keys()].sort()) {
    const entry = entries.get(key)!;
    const { rowId, colId } = entry;
    if (removedRows.has(rowId) || removedCols.has(colId)) continue;

    const b = entry.base;
    // A cell that disappeared with a row or column the side deleted did not change on its own.
    const o = deletedRows.ours.has(rowId) || deletedCols.ours.has(colId) ? b : entry.ours;
    const t = deletedRows.theirs.has(rowId) || deletedCols.theirs.has(colId) ? b : entry.theirs;

    let result: Hash | undefined;
    if (o === t) result = o;
    else if (o === b) result = t;
    else if (t === b) result = o;
    else {
      const merged = mergeCellData(readCell(b), readCell(o), readCell(t));
      if (merged !== CONFLICT) {
        result = putCell(merged);
      } else {
        const baseCell = readCell(b);
        const oursCell = readCell(o);
        const theirsCell = readCell(t);
        const resolution = declareConflict(ctx, `cell:${sheetId}:${rowId}:${colId}`, {
          kind: 'cell',
          sheetId,
          rowId,
          colId,
          base: baseCell,
          ours: oursCell,
          theirs: theirsCell,
        });
        if (resolution === null || resolution.choice === 'ours') result = o;
        else if (resolution.choice === 'theirs') result = t;
        else if (resolution.choice === 'base') result = b;
        else if (resolution.choice === 'custom') result = putCell(resolution.cell ?? null);
        else throw new MergeError(`"${resolution.choice}" cannot settle a cell conflict`);
      }
    }

    if (result === b) continue;
    edits.push({ rowId, colId, hash: result ?? null });

    // Remember formulas that a side wrote, to look for references the other side deleted.
    const resultCell = readCell(result);
    if (resultCell?.formula !== undefined && !sameJson(resultCell.formula, readCell(b)?.formula)) {
      const author: Side | null =
        sameJson(resultCell.formula, readCell(entry.ours)?.formula) && entry.oursChanged
          ? 'ours'
          : entry.theirsChanged && sameJson(resultCell.formula, readCell(entry.theirs)?.formula)
            ? 'theirs'
            : null;
      if (author) ctx.candidates.push({ sheetId, rowId, colId, author });
    }
  }

  let buckets = base.buckets;
  buckets = dropRowCells(store, buckets, removedRows);
  buckets = dropColCells(store, buckets, removedCols);
  buckets = updateBuckets(store, buckets, edits);

  return { ...base, name, rows, cols, buckets };
}
