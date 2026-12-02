import { getTyped, type ObjectStore } from './store';
import type { ColId, Hash, RowId, SheetId } from './types';

/**
 * A sheet as the engine works with it: row and column order as plain ID lists.
 *
 * In storage, a sheet keeps its row order and column order in separate `axis` objects, so editing
 * a cell rewrites only the small sheet object and not the list of every row ID (which, for a
 * 100,000-row sheet, is about 3 MB).
 *
 * The ID lists of a loaded sheet are frozen: they may be shared with other loads of the same
 * object. Make a copy before changing them.
 */
export interface Sheet {
  id: SheetId;
  name: string;
  rows: readonly RowId[];
  cols: readonly ColId[];
  /** Cell tree, see `cells.ts`. */
  buckets: Record<string, Hash>;
}

/** Axis lists are large and immutable, so recently used ones are kept parsed. */
const AXIS_CACHE_SIZE = 64;
const axisCache = new Map<Hash, readonly string[]>();

function readAxis(store: ObjectStore, hash: Hash): readonly string[] {
  const cached = axisCache.get(hash);
  if (cached) {
    // Refresh its position so the least recently used entry is evicted first.
    axisCache.delete(hash);
    axisCache.set(hash, cached);
    return cached;
  }
  const ids = Object.freeze(getTyped(store, hash, 'axis').ids);
  axisCache.set(hash, ids);
  if (axisCache.size > AXIS_CACHE_SIZE) axisCache.delete(axisCache.keys().next().value!);
  return ids;
}

function writeAxis(store: ObjectStore, ids: readonly string[]): Hash {
  const hash = store.put({ type: 'axis', ids: [...ids] });
  if (!axisCache.has(hash)) {
    axisCache.set(hash, Object.isFrozen(ids) ? ids : Object.freeze([...ids]));
    if (axisCache.size > AXIS_CACHE_SIZE) axisCache.delete(axisCache.keys().next().value!);
  }
  return hash;
}

export function loadSheet(store: ObjectStore, hash: Hash): Sheet {
  const object = getTyped(store, hash, 'sheet');
  return {
    id: object.id,
    name: object.name,
    rows: readAxis(store, object.rows),
    cols: readAxis(store, object.cols),
    buckets: object.buckets,
  };
}

export function putSheet(store: ObjectStore, sheet: Sheet): Hash {
  return store.put({
    type: 'sheet',
    id: sheet.id,
    name: sheet.name,
    rows: writeAxis(store, sheet.rows),
    cols: writeAxis(store, sheet.cols),
    buckets: sheet.buckets,
  });
}
