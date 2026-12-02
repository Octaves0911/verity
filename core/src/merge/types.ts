import type { Json } from '../canonical';
import type { FormulaTarget } from '../formula/refs';
import type { CellData, ColId, Hash, RowId, SheetId } from '../types';

export type Side = 'ours' | 'theirs';

/** A value that may be absent. `null` means the key does not exist on that side. */
export type Present = { value: Json } | null;

interface ConflictBase {
  /** Stable identifier, derived from what conflicts. Resolutions are keyed by it. */
  id: string;
  resolved: boolean;
  resolution: Resolution | null;
}

export type ConflictDetail =
  /** Both sides changed the same cell differently, or one edited it and the other cleared it. */
  | {
      kind: 'cell';
      sheetId: SheetId;
      rowId: RowId;
      colId: ColId;
      base: CellData | null;
      ours: CellData | null;
      theirs: CellData | null;
    }
  /** One side deleted a row or column that the other side edited. */
  | {
      kind: 'axis-edit-delete';
      axis: 'row' | 'col';
      sheetId: SheetId;
      axisId: string;
      deletedBy: Side;
      editedCells: Array<{ rowId: RowId; colId: ColId }>;
    }
  /** Both sides moved the same row, column or sheet to different places. */
  | { kind: 'axis-move'; axis: 'row' | 'col' | 'sheet'; sheetId: SheetId | null; axisId: string }
  /** One side deleted a sheet that the other side changed. */
  | { kind: 'sheet-edit-delete'; sheetId: SheetId; deletedBy: Side }
  /** Both sides created a sheet with the same ID but different contents. */
  | { kind: 'sheet-add-add'; sheetId: SheetId }
  /** A sheet name, named range or setting that both sides changed differently. */
  | {
      kind: 'value';
      scope: 'sheet-name' | 'named-range' | 'setting';
      sheetId: SheetId | null;
      key: string;
      base: Present;
      ours: Present;
      theirs: Present;
    }
  /** One side edited a formula that points at a row, column or sheet the other side deleted. */
  | {
      kind: 'dangling-reference';
      sheetId: SheetId;
      rowId: RowId;
      colId: ColId;
      authoredBy: Side;
      cell: CellData;
      targets: FormulaTarget[];
    };

export type Conflict = ConflictBase & ConflictDetail;

/**
 * How to settle a conflict.
 *  - `ours` / `theirs` / `base`: take that version (not every conflict offers every choice).
 *  - `delete` / `keep`: for edit-versus-delete conflicts, and `keep` also acknowledges a
 *    dangling reference.
 *  - `custom`: supply the result: a cell for cell and dangling-reference conflicts, a JSON value
 *    for value conflicts.
 */
export type Resolution =
  | { choice: 'ours' }
  | { choice: 'theirs' }
  | { choice: 'base' }
  | { choice: 'delete' }
  | { choice: 'keep' }
  | { choice: 'custom'; cell?: CellData | null; value?: Json };

export type Resolutions = Record<string, Resolution>;

export interface MergeWarning {
  kind: 'dangling-reference';
  sheetId: SheetId;
  rowId: RowId;
  colId: ColId;
  targets: FormulaTarget[];
}

export interface MergeResult {
  /**
   * The merged snapshot. Unresolved conflicts are settled with "ours" so the snapshot is always
   * usable for previews, but a merge is only complete when `unresolved` is 0.
   */
  snapshot: Hash;
  /** Sorted by ID. */
  conflicts: Conflict[];
  unresolved: number;
  warnings: MergeWarning[];
  /** Resolution IDs that did not match any conflict (for example, after the branches changed). */
  staleResolutions: string[];
}

export class MergeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MergeError';
  }
}
