import type { Area } from './geometry';

/** Grid sizes in pixels. Must match the `.grid-*` styles in globals.css. */
export const ROW_HEIGHT = 24;
export const COL_WIDTH = 104;
export const HEADER_HEIGHT = 24;
export const HEADER_WIDTH = 52;
const OVERSCAN_ROWS = 10;
const OVERSCAN_COLS = 4;

export interface Frozen {
  rows: number;
  cols: number;
}

export interface Viewport {
  scrollTop: number;
  scrollLeft: number;
  width: number;
  height: number;
}

/** Rows and columns to render for a scroll position (frozen ones are always rendered on top). */
export function visibleArea(
  vp: Viewport,
  rowCount: number,
  colCount: number,
  frozen: Frozen,
): Area {
  const firstRow = Math.floor(vp.scrollTop / ROW_HEIGHT) + frozen.rows;
  const lastRow = Math.ceil((vp.scrollTop + vp.height - HEADER_HEIGHT) / ROW_HEIGHT);
  const firstCol = Math.floor(vp.scrollLeft / COL_WIDTH) + frozen.cols;
  const lastCol = Math.ceil((vp.scrollLeft + vp.width - HEADER_WIDTH) / COL_WIDTH);
  return {
    row0: Math.max(frozen.rows, firstRow - OVERSCAN_ROWS),
    row1: Math.min(rowCount - 1, lastRow + OVERSCAN_ROWS),
    col0: Math.max(frozen.cols, firstCol - OVERSCAN_COLS),
    col1: Math.min(colCount - 1, lastCol + OVERSCAN_COLS),
  };
}

/** The scroll position that brings a cell fully into view, or the current one if it already is. */
export function scrollToShow(
  vp: Viewport,
  row: number,
  col: number,
  frozen: Frozen,
): { scrollTop: number; scrollLeft: number } {
  let { scrollTop, scrollLeft } = vp;
  if (row >= frozen.rows) {
    const top = row * ROW_HEIGHT;
    const bandTop = scrollTop + frozen.rows * ROW_HEIGHT;
    if (top < bandTop) scrollTop = top - frozen.rows * ROW_HEIGHT;
    else if (HEADER_HEIGHT + top + ROW_HEIGHT > scrollTop + vp.height) {
      scrollTop = HEADER_HEIGHT + top + ROW_HEIGHT - vp.height;
    }
  }
  if (col >= frozen.cols) {
    const left = col * COL_WIDTH;
    const bandLeft = scrollLeft + frozen.cols * COL_WIDTH;
    if (left < bandLeft) scrollLeft = left - frozen.cols * COL_WIDTH;
    else if (HEADER_WIDTH + left + COL_WIDTH > scrollLeft + vp.width) {
      scrollLeft = HEADER_WIDTH + left + COL_WIDTH - vp.width;
    }
  }
  return { scrollTop: Math.max(0, scrollTop), scrollLeft: Math.max(0, scrollLeft) };
}

/** Rows visible at once, for Page Up / Page Down. */
export const pageRows = (height: number) =>
  Math.max(1, Math.floor((height - HEADER_HEIGHT) / ROW_HEIGHT) - 1);
