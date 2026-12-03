import { canonicalize } from '../canonical';
import type { ObjectStore } from '../store';
import type { CellData, ColId, RowId, SheetId } from '../types';
import {
  MergeError,
  type Conflict,
  type ConflictDetail,
  type Present,
  type Resolution,
  type Resolutions,
  type Side,
} from './types';

/** A formula cell that one side wrote. Checked later for references the other side deleted. */
export interface DanglingCandidate {
  sheetId: SheetId;
  rowId: RowId;
  colId: ColId;
  author: Side;
}

export interface MergeContext {
  store: ObjectStore;
  resolutions: Resolutions;
  conflicts: Conflict[];
  usedResolutions: Set<string>;
  candidates: DanglingCandidate[];
}

export function createMergeContext(store: ObjectStore, resolutions: Resolutions): MergeContext {
  return { store, resolutions, conflicts: [], usedResolutions: new Set(), candidates: [] };
}

const ALLOWED: Record<ConflictDetail['kind'], Array<Resolution['choice']>> = {
  cell: ['ours', 'theirs', 'base', 'custom'],
  'axis-edit-delete': ['delete', 'keep', 'ours', 'theirs'],
  'axis-move': ['ours', 'theirs'],
  'sheet-edit-delete': ['delete', 'keep', 'ours', 'theirs'],
  'sheet-add-add': ['ours', 'theirs'],
  value: ['ours', 'theirs', 'base', 'custom'],
  'dangling-reference': ['keep', 'custom'],
};

/**
 * Records a conflict and returns how it was resolved, or `null` if it is still open.
 * Throws if the supplied resolution is not allowed for this kind of conflict.
 */
export function declareConflict(
  ctx: MergeContext,
  id: string,
  detail: ConflictDetail,
): Resolution | null {
  const resolution = ctx.resolutions[id] ?? null;
  if (resolution) {
    if (!ALLOWED[detail.kind].includes(resolution.choice)) {
      throw new MergeError(
        `"${resolution.choice}" is not a valid way to resolve a ${detail.kind} conflict`,
      );
    }
    if (resolution.choice === 'custom') {
      const needsCell = detail.kind === 'cell' || detail.kind === 'dangling-reference';
      if (needsCell && resolution.cell === undefined) {
        throw new MergeError(`A custom resolution of ${id} needs a cell`);
      }
      if (detail.kind === 'value' && resolution.value === undefined) {
        throw new MergeError(`A custom resolution of ${id} needs a value`);
      }
    }
    ctx.usedResolutions.add(id);
  }
  ctx.conflicts.push({ id, resolved: resolution !== null, resolution, ...detail } as Conflict);
  return resolution;
}

export const sameJson = (a: unknown, b: unknown): boolean =>
  a === undefined || b === undefined ? a === b : canonicalize(a) === canonicalize(b);

/** Result of a three-way decision on one value. */
export type ThreeWay<T> = { conflict: false; value: T } | { conflict: true };

/** The classic rule: take the side that changed, and flag it if both changed differently. */
export function threeWay<T>(
  base: T,
  ours: T,
  theirs: T,
  equal: (a: T, b: T) => boolean = (a, b) => a === b,
): ThreeWay<T> {
  if (equal(ours, theirs)) return { conflict: false, value: ours };
  if (equal(ours, base)) return { conflict: false, value: theirs };
  if (equal(theirs, base)) return { conflict: false, value: ours };
  return { conflict: true };
}

export function present(value: unknown): Present {
  return value === undefined ? null : { value: value as never };
}

export function sideOf(deletedBy: Side): Side {
  return deletedBy === 'ours' ? 'theirs' : 'ours';
}

/** `CellData` with only the fields that matter, for comparison. */
export function cellKeyOf(cell: CellData | null): string {
  return cell === null ? 'null' : canonicalize(cell);
}
