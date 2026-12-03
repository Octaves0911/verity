import { canonicalize } from '../canonical';
import { getTyped, hashObject, type ObjectStore } from '../store';
import { loadSheet, putSheet, type Sheet } from '../sheets';
import type { CellData, Hash } from '../types';
import {
  dropColCells,
  dropRowCells,
  getCellHash,
  updateBuckets,
  type CellHashEdit,
} from '../cells';
import { addSheet, cellKey, toCellObject } from '../workbook';
import { DiffApplyError, type SheetModification, type WorkbookDiff } from './types';

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

function cellHash(cell: CellData | null): Hash | undefined {
  return cell === null ? undefined : hashObject(toCellObject(cell));
}

function applyToSheet(store: ObjectStore, sheet: Sheet, change: SheetModification): Sheet {
  if (change.rows && !sameList(sheet.rows, change.rows.before)) {
    throw new DiffApplyError(
      `Rows of sheet "${sheet.name}" are not in the state this change expects`,
    );
  }
  if (change.cols && !sameList(sheet.cols, change.cols.before)) {
    throw new DiffApplyError(
      `Columns of sheet "${sheet.name}" are not in the state this change expects`,
    );
  }
  if (change.name && sheet.name !== change.name.before) {
    throw new DiffApplyError(`Sheet "${sheet.name}" was renamed since this change was made`);
  }

  const rows = change.rows ? [...change.rows.after] : sheet.rows;
  const cols = change.cols ? [...change.cols.after] : sheet.cols;
  const rowSet = new Set(rows);
  const colSet = new Set(cols);

  // Cells that live in deleted rows or columns go away with them.
  let buckets = sheet.buckets;
  if (change.rows) buckets = dropRowCells(store, buckets, change.rows.deleted);
  if (change.cols) buckets = dropColCells(store, buckets, new Set(change.cols.deleted));

  const edits: CellHashEdit[] = [];
  for (const cell of change.cells) {
    const key = cellKey(cell.rowId, cell.colId);
    const current = getCellHash(store, buckets, cell.rowId, cell.colId);
    // A structural removal was already carried out above, so there is nothing left to compare.
    const alreadyGone = cell.structural && cell.after === null;
    if (!alreadyGone && current !== cellHash(cell.before)) {
      throw new DiffApplyError(`Cell ${key} is not in the state this change expects`);
    }
    if (cell.after !== null && (!rowSet.has(cell.rowId) || !colSet.has(cell.colId))) {
      throw new DiffApplyError(`Cell ${key} points at a row or column that does not exist`);
    }
    edits.push({
      rowId: cell.rowId,
      colId: cell.colId,
      hash: cell.after === null ? null : store.put(toCellObject(cell.after)),
    });
  }
  buckets = updateBuckets(store, buckets, edits);

  return { ...sheet, name: change.name ? change.name.after : sheet.name, rows, cols, buckets };
}

function applyKeyed(
  target: Record<string, unknown>,
  changes: WorkbookDiff['namedRanges'],
  what: string,
): void {
  for (const change of changes) {
    const exists = Object.prototype.hasOwnProperty.call(target, change.key);
    const current = target[change.key];
    const matches =
      change.kind === 'added'
        ? !exists
        : exists && canonicalize(current) === canonicalize(change.before);
    if (!matches) {
      throw new DiffApplyError(`${what} "${change.key}" is not in the state this change expects`);
    }
    if (change.kind === 'removed') delete target[change.key];
    else target[change.key] = change.after;
  }
}

/**
 * Applies a diff to a snapshot and returns the new snapshot hash. Every change is checked
 * against the current contents first, so applying a diff to the wrong base throws
 * `DiffApplyError` instead of silently producing something else.
 *
 * For any snapshots a and b, `applyDiff(store, a, diffSnapshots(store, a, b))` is `b`.
 */
export function applyDiff(store: ObjectStore, base: Hash, diff: WorkbookDiff): Hash {
  let snapshot = getTyped(store, base, 'snapshot');
  let hash = base;

  // Sheets that are removed or added.
  for (const change of diff.sheets) {
    if (change.kind === 'removed') {
      const current = snapshot.sheets[change.sheetId];
      if (current === undefined) throw new DiffApplyError(`Sheet ${change.sheetId} does not exist`);
      const sheets = { ...snapshot.sheets };
      delete sheets[change.sheetId];
      hash = store.put({
        ...snapshot,
        sheetOrder: snapshot.sheetOrder.filter((id) => id !== change.sheetId),
        sheets,
      });
      snapshot = getTyped(store, hash, 'snapshot');
    } else if (change.kind === 'added') {
      if (snapshot.sheets[change.sheetId] !== undefined) {
        throw new DiffApplyError(`Sheet ${change.sheetId} already exists`);
      }
      hash = addSheet(store, hash, change.sheet);
      snapshot = getTyped(store, hash, 'snapshot');
    }
  }

  // Sheets that are edited in place.
  const sheets = { ...snapshot.sheets };
  for (const change of diff.sheets) {
    if (change.kind !== 'modified') continue;
    const current = sheets[change.sheetId];
    if (current === undefined) throw new DiffApplyError(`Sheet ${change.sheetId} does not exist`);
    sheets[change.sheetId] = putSheet(
      store,
      applyToSheet(store, loadSheet(store, current), change),
    );
  }

  // Sheet order.
  let sheetOrder = snapshot.sheetOrder;
  if (diff.sheetOrder) {
    const target = diff.sheetOrder.after;
    const have = new Set(Object.keys(sheets));
    if (target.length !== have.size || !target.every((id) => have.has(id))) {
      throw new DiffApplyError('The sheet list is not in the state this change expects');
    }
    sheetOrder = [...target];
  }

  const namedRanges = { ...snapshot.namedRanges };
  const settings = { ...snapshot.settings };
  applyKeyed(namedRanges, diff.namedRanges, 'Named range');
  applyKeyed(settings, diff.settings, 'Setting');

  return store.put({ type: 'snapshot', sheetOrder, sheets, namedRanges, settings });
}
