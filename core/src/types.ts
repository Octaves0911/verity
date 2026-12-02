import type { Json } from './canonical';

export type Hash = string;
export type RowId = string;
export type ColId = string;
export type SheetId = string;

/** A literal cell value. Computed results are never stored; only inputs are. */
export type CellValue = number | string | boolean | null;

/**
 * Cell contents as written by a user.
 * `formula` holds the ID-based token tree (see the formula module); it is `Json` here so the
 * object store does not depend on the formula implementation.
 */
export interface CellData {
  value: CellValue;
  formula?: Json;
  format?: string;
  note?: string;
}

/** Immutable, content-addressed objects. */
export interface CellObject extends CellData {
  type: 'cell';
}

export interface SheetObject {
  type: 'sheet';
  id: SheetId;
  name: string;
  /** Hash of an AxisObject with the ordered row IDs. Load sheets with `loadSheet`. */
  rows: Hash;
  /** Hash of an AxisObject with the ordered column IDs. */
  cols: Hash;
  /**
   * Cells, grouped to keep edits cheap: last character of the row ID -> hash of a BucketObject.
   * See `cells.ts`.
   */
  buckets: Record<string, Hash>;
}

/** The order of a sheet's rows or columns. Kept apart from the sheet so cell edits do not copy it. */
export interface AxisObject {
  type: 'axis';
  ids: string[];
}

/** Part of a sheet's cell tree: the rows whose ID ends in one character. */
export interface BucketObject {
  type: 'bucket';
  /** Row ID -> hash of that row's RowObject. */
  rows: Record<RowId, Hash>;
}

/** The cells of one row. */
export interface RowObject {
  type: 'row';
  /** Column ID -> hash of a CellObject. */
  cells: Record<ColId, Hash>;
}

export interface SnapshotObject {
  type: 'snapshot';
  sheetOrder: SheetId[];
  sheets: Record<SheetId, Hash>;
  namedRanges: Record<string, Json>;
  settings: Record<string, Json>;
}

export interface Author {
  name: string;
  email?: string;
}

/** An immutable saved version. Merge commits have two parents. */
export interface CommitObject {
  type: 'commit';
  snapshot: Hash;
  parents: Hash[];
  author: Author;
  /** Milliseconds since the epoch. Informational only; no engine logic depends on it. */
  timestamp: number;
  message: string;
  body?: string;
}

export type VerityObject =
  | CellObject
  | RowObject
  | BucketObject
  | AxisObject
  | SheetObject
  | SnapshotObject
  | CommitObject;

/** Fully materialized (in-memory) forms, used for import, export and tests. */
export interface SheetData {
  id: SheetId;
  name: string;
  rows: RowId[];
  cols: ColId[];
  /** Keyed by `cellKey(rowId, colId)`. */
  cells: Record<string, CellData>;
}

export interface WorkbookData {
  sheets: SheetData[];
  namedRanges: Record<string, Json>;
  settings: Record<string, Json>;
}
