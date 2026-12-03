/** Small address helpers for the UI. Kept local so the page bundle does not pull in the engine. */

export interface Pos {
  row: number;
  col: number;
}

/** Inclusive, 0-based. Same shape as the engine's CellWindow. */
export interface Area {
  row0: number;
  row1: number;
  col0: number;
  col1: number;
}

export function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export const addressOf = (pos: Pos): string => `${colLetters(pos.col)}${pos.row + 1}`;

export function areaLabel(area: Area): string {
  const a = addressOf({ row: area.row0, col: area.col0 });
  const b = addressOf({ row: area.row1, col: area.col1 });
  return a === b ? a : `${a}:${b}`;
}

export const areaContains = (area: Area, pos: Pos): boolean =>
  pos.row >= area.row0 && pos.row <= area.row1 && pos.col >= area.col0 && pos.col <= area.col1;

export const areaSize = (area: Area) => ({
  rows: area.row1 - area.row0 + 1,
  cols: area.col1 - area.col0 + 1,
});

/** Parses "B4" or "b4" into a position, or null. */
export function parseAddress(text: string): Pos | null {
  const match = /^\s*([A-Za-z]{1,3})([0-9]{1,7})\s*$/.exec(text);
  if (!match) return null;
  let col = 0;
  for (const ch of match[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  const row = Number(match[2]);
  if (row < 1) return null;
  return { row: row - 1, col: col - 1 };
}
