import { getCellHash } from '../cells';
import { getCommit } from '../repo/history';
import { loadSheet } from '../sheets';
import type { ObjectStore } from '../store';
import type { ColId, Hash, RowId, SheetId } from '../types';
import { getSnapshot } from '../workbook';

/** One version that changed a cell's content (what was typed: value, formula or format). */
export interface CellHistoryEntry {
  commit: Hash;
  /** The parent it changed from; null for the first version. */
  parent: Hash | null;
  /** Content hashes; undefined means the cell was empty (or its sheet did not exist). */
  before: Hash | undefined;
  after: Hash | undefined;
}

/** The content hash of a cell in a version, or undefined when it is empty. */
export function cellAt(
  store: ObjectStore,
  commit: Hash,
  sheetId: SheetId,
  rowId: RowId,
  colId: ColId,
): Hash | undefined {
  const sheetHash = getSnapshot(store, getCommit(store, commit).snapshot).sheets[sheetId];
  if (sheetHash === undefined) return undefined;
  return getCellHash(store, loadSheet(store, sheetHash).buckets, rowId, colId);
}

/**
 * Blame for one cell: the versions that changed it, newest first, following history back from
 * `head`. Rows and columns are matched by ID, so moves and insertions elsewhere do not show up.
 *
 * At a merge, a cell that matches one of the parents came from that parent, so the search goes on
 * there (the first such parent, so the answer is deterministic); a cell that matches no parent was
 * decided in the merge itself. Otherwise it follows the first parent.
 */
export function cellHistory(
  store: ObjectStore,
  head: Hash,
  sheetId: SheetId,
  rowId: RowId,
  colId: ColId,
  limit = 200,
): CellHistoryEntry[] {
  const at = (commit: Hash) => cellAt(store, commit, sheetId, rowId, colId);
  const out: CellHistoryEntry[] = [];
  let current = head;
  let content = at(current);
  while (out.length < limit) {
    const { parents } = getCommit(store, current);
    if (parents.length === 0) {
      if (content !== undefined)
        out.push({ commit: current, parent: null, before: undefined, after: content });
      break;
    }
    const before = parents.map(at);
    const same = before.findIndex((c) => c === content);
    if (same >= 0) {
      current = parents[same]!;
      continue;
    }
    out.push({ commit: current, parent: parents[0]!, before: before[0], after: content });
    current = parents[0]!;
    content = before[0];
  }
  return out;
}
