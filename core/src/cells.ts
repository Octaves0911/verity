import { getTyped, type ObjectStore } from './store';
import type { ColId, Hash, RowId } from './types';

/**
 * Cell storage tree.
 *
 * A sheet does not hold a flat map of every cell, because then each edit would rewrite (and
 * keep a copy of) a map as large as the sheet. Cells are grouped instead:
 *
 *   sheet.buckets[last character of row ID] -> bucket { rows: rowId -> row hash }
 *   row { cells: colId -> cell hash }
 *
 * Editing one cell rewrites one row, one bucket and the sheet. Bucketing by the row ID's last
 * character keeps buckets stable when rows are inserted, deleted or moved.
 */

export type Buckets = Record<string, Hash>;

export interface CellHashEntry {
  rowId: RowId;
  colId: ColId;
  hash: Hash;
}

export interface CellHashChange {
  rowId: RowId;
  colId: ColId;
  before: Hash | undefined;
  after: Hash | undefined;
}

export function bucketOf(rowId: RowId): string {
  return rowId.length > 0 ? rowId[rowId.length - 1]! : '_';
}

function readBucket(store: ObjectStore, buckets: Buckets, key: string): Record<RowId, Hash> {
  const hash = buckets[key];
  return hash === undefined ? {} : getTyped(store, hash, 'bucket').rows;
}

function readRow(store: ObjectStore, rows: Record<RowId, Hash>, rowId: RowId): Record<ColId, Hash> {
  const hash = rows[rowId];
  return hash === undefined ? {} : getTyped(store, hash, 'row').cells;
}

/** All cells of a sheet, as (row, column, cell hash). */
export function* cellEntries(store: ObjectStore, buckets: Buckets): Generator<CellHashEntry> {
  for (const bucketHash of Object.values(buckets)) {
    const rows = getTyped(store, bucketHash, 'bucket').rows;
    for (const [rowId, rowHash] of Object.entries(rows)) {
      const cells = getTyped(store, rowHash, 'row').cells;
      for (const [colId, hash] of Object.entries(cells)) yield { rowId, colId, hash };
    }
  }
}

export function getCellHash(
  store: ObjectStore,
  buckets: Buckets,
  rowId: RowId,
  colId: ColId,
): Hash | undefined {
  return readRow(store, readBucket(store, buckets, bucketOf(rowId)), rowId)[colId];
}

export interface CellHashEdit {
  rowId: RowId;
  colId: ColId;
  /** `null` removes the cell. */
  hash: Hash | null;
}

/**
 * Applies cell edits and returns the new bucket map. Only the rows and buckets that contain an
 * edited cell are rewritten. Empty rows and buckets are removed, so equal contents always give
 * equal hashes.
 */
export function updateBuckets(
  store: ObjectStore,
  buckets: Buckets,
  edits: CellHashEdit[],
): Buckets {
  const byRow = new Map<RowId, Map<ColId, Hash | null>>();
  for (const edit of edits) {
    let cols = byRow.get(edit.rowId);
    if (!cols) byRow.set(edit.rowId, (cols = new Map()));
    cols.set(edit.colId, edit.hash);
  }
  const rowsByBucket = new Map<string, RowId[]>();
  for (const rowId of byRow.keys()) {
    const key = bucketOf(rowId);
    const list = rowsByBucket.get(key);
    if (list) list.push(rowId);
    else rowsByBucket.set(key, [rowId]);
  }

  const next: Buckets = { ...buckets };
  for (const [key, rowIds] of rowsByBucket) {
    const rows = { ...readBucket(store, buckets, key) };
    for (const rowId of rowIds) {
      const cells = { ...readRow(store, rows, rowId) };
      for (const [colId, hash] of byRow.get(rowId)!) {
        if (hash === null) delete cells[colId];
        else cells[colId] = hash;
      }
      if (Object.keys(cells).length === 0) delete rows[rowId];
      else rows[rowId] = store.put({ type: 'row', cells });
    }
    if (Object.keys(rows).length === 0) delete next[key];
    else next[key] = store.put({ type: 'bucket', rows });
  }
  return next;
}

/** Builds a bucket map from scratch. */
export function buildBuckets(store: ObjectStore, entries: Iterable<CellHashEntry>): Buckets {
  const edits: CellHashEdit[] = [];
  for (const { rowId, colId, hash } of entries) edits.push({ rowId, colId, hash });
  return updateBuckets(store, {}, edits);
}

/** Removes every cell in the given rows. Only the affected buckets are touched. */
export function dropRowCells(
  store: ObjectStore,
  buckets: Buckets,
  rowIds: Iterable<RowId>,
): Buckets {
  const byBucket = new Map<string, RowId[]>();
  for (const rowId of rowIds) {
    const key = bucketOf(rowId);
    const list = byBucket.get(key);
    if (list) list.push(rowId);
    else byBucket.set(key, [rowId]);
  }
  const next: Buckets = { ...buckets };
  for (const [key, ids] of byBucket) {
    const rows = { ...readBucket(store, buckets, key) };
    let changed = false;
    for (const id of ids) {
      if (id in rows) {
        delete rows[id];
        changed = true;
      }
    }
    if (!changed) continue;
    if (Object.keys(rows).length === 0) delete next[key];
    else next[key] = store.put({ type: 'bucket', rows });
  }
  return next;
}

/** Removes every cell in the given columns. Rows that do not have those columns are untouched. */
export function dropColCells(store: ObjectStore, buckets: Buckets, colIds: Set<ColId>): Buckets {
  if (colIds.size === 0) return buckets;
  const next: Buckets = { ...buckets };
  for (const [key, bucketHash] of Object.entries(buckets)) {
    const rows = { ...getTyped(store, bucketHash, 'bucket').rows };
    let changed = false;
    for (const [rowId, rowHash] of Object.entries(rows)) {
      const cells = getTyped(store, rowHash, 'row').cells;
      const kept = Object.fromEntries(
        Object.entries(cells).filter(([colId]) => !colIds.has(colId)),
      );
      if (Object.keys(kept).length === Object.keys(cells).length) continue;
      changed = true;
      if (Object.keys(kept).length === 0) delete rows[rowId];
      else rows[rowId] = store.put({ type: 'row', cells: kept });
    }
    if (!changed) continue;
    if (Object.keys(rows).length === 0) delete next[key];
    else next[key] = store.put({ type: 'bucket', rows });
  }
  return next;
}

/**
 * Cells that differ between two bucket maps. Buckets, rows and cells with equal hashes are
 * skipped without being read, so the cost follows the size of the change, not of the sheet.
 */
export function diffBuckets(store: ObjectStore, a: Buckets, b: Buckets): CellHashChange[] {
  const out: CellHashChange[] = [];
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[key] === b[key]) continue;
    const rowsA = readBucket(store, a, key);
    const rowsB = readBucket(store, b, key);
    for (const rowId of new Set([...Object.keys(rowsA), ...Object.keys(rowsB)])) {
      if (rowsA[rowId] === rowsB[rowId]) continue;
      const cellsA = readRow(store, rowsA, rowId);
      const cellsB = readRow(store, rowsB, rowId);
      for (const colId of new Set([...Object.keys(cellsA), ...Object.keys(cellsB)])) {
        if (cellsA[colId] !== cellsB[colId]) {
          out.push({ rowId, colId, before: cellsA[colId], after: cellsB[colId] });
        }
      }
    }
  }
  return out;
}

export function countCells(store: ObjectStore, buckets: Buckets): number {
  let count = 0;
  for (const bucketHash of Object.values(buckets)) {
    for (const rowHash of Object.values(getTyped(store, bucketHash, 'bucket').rows)) {
      count += Object.keys(getTyped(store, rowHash, 'row').cells).length;
    }
  }
  return count;
}
