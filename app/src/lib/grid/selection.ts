import type { Area, Pos } from './geometry';

/**
 * The cell cursor and the selected range. `active` is the cell that typing goes into; the range
 * runs from `anchor` to `head`. Shift+arrow moves `head` and keeps `anchor`.
 */
export interface Selection {
  active: Pos;
  anchor: Pos;
  head: Pos;
}

export interface Bounds {
  rows: number;
  cols: number;
}

export const selectionAt = (pos: Pos): Selection => ({ active: pos, anchor: pos, head: pos });

export function selectedArea(sel: Selection): Area {
  return {
    row0: Math.min(sel.anchor.row, sel.head.row),
    row1: Math.max(sel.anchor.row, sel.head.row),
    col0: Math.min(sel.anchor.col, sel.head.col),
    col1: Math.max(sel.anchor.col, sel.head.col),
  };
}

const clamp = (pos: Pos, bounds: Bounds): Pos => ({
  row: Math.min(Math.max(pos.row, 0), Math.max(bounds.rows - 1, 0)),
  col: Math.min(Math.max(pos.col, 0), Math.max(bounds.cols - 1, 0)),
});

export interface NavKey {
  key: string;
  shift?: boolean;
  /** Ctrl on Windows and Linux, Cmd on Mac. */
  mod?: boolean;
}

/**
 * Where the selection goes for a navigation key, or null if the key does not navigate.
 * Arrows move one cell (Ctrl/Cmd: to the sheet edge); Shift extends the range. Tab and Enter
 * move right and down (with Shift: left and up) inside a multi-cell range without losing it.
 */
export function navigate(
  sel: Selection,
  nav: NavKey,
  bounds: Bounds,
  pageRows: number,
): Selection | null {
  const { key, shift = false, mod = false } = nav;
  const from = shift ? sel.head : sel.active;
  let to: Pos | null = null;

  switch (key) {
    case 'ArrowUp':
      to = { row: mod ? 0 : from.row - 1, col: from.col };
      break;
    case 'ArrowDown':
      to = { row: mod ? bounds.rows - 1 : from.row + 1, col: from.col };
      break;
    case 'ArrowLeft':
      to = { row: from.row, col: mod ? 0 : from.col - 1 };
      break;
    case 'ArrowRight':
      to = { row: from.row, col: mod ? bounds.cols - 1 : from.col + 1 };
      break;
    case 'Home':
      to = mod ? { row: 0, col: 0 } : { row: from.row, col: 0 };
      break;
    case 'End':
      to = mod
        ? { row: bounds.rows - 1, col: bounds.cols - 1 }
        : { row: from.row, col: bounds.cols - 1 };
      break;
    case 'PageUp':
      to = { row: from.row - pageRows, col: from.col };
      break;
    case 'PageDown':
      to = { row: from.row + pageRows, col: from.col };
      break;
    case 'Tab':
    case 'Enter':
      return stepWithin(sel, key === 'Tab' ? 'across' : 'down', shift, bounds);
    default:
      return null;
  }
  const target = clamp(to, bounds);
  // Extending always grows from the active cell, so the active cell stays inside the range even
  // after Tab or Enter moved it within a selection.
  return shift ? { active: sel.active, anchor: sel.active, head: target } : selectionAt(target);
}

/** Tab / Enter: move the active cell, wrapping inside a selected range, or plainly outside one. */
function stepWithin(
  sel: Selection,
  direction: 'across' | 'down',
  backwards: boolean,
  bounds: Bounds,
): Selection {
  const area = selectedArea(sel);
  const single = area.row0 === area.row1 && area.col0 === area.col1;
  const step = backwards ? -1 : 1;
  if (single) {
    const next =
      direction === 'across'
        ? { row: sel.active.row, col: sel.active.col + step }
        : { row: sel.active.row + step, col: sel.active.col };
    return selectionAt(clamp(next, bounds));
  }
  let { row, col } = sel.active;
  if (direction === 'across') {
    col += step;
    if (col > area.col1) [col, row] = [area.col0, row + 1 > area.row1 ? area.row0 : row + 1];
    if (col < area.col0) [col, row] = [area.col1, row - 1 < area.row0 ? area.row1 : row - 1];
  } else {
    row += step;
    if (row > area.row1) [row, col] = [area.row0, col + 1 > area.col1 ? area.col0 : col + 1];
    if (row < area.row0) [row, col] = [area.row1, col - 1 < area.col0 ? area.col1 : col - 1];
  }
  return { ...sel, active: { row, col } };
}
