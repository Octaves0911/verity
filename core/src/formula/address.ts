/** A1-style address helpers. Indexes are 0-based; A1 text is 1-based for rows. */

export const MAX_COLS = 16384; // XFD
export const MAX_ROWS = 1048576;

export function colToLetters(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_COLS) {
    throw new RangeError(`Column index out of range: ${index}`);
  }
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Returns the 0-based column index for letters such as "A" or "AA", or -1 if invalid. */
export function lettersToCol(letters: string): number {
  if (!/^[A-Za-z]{1,3}$/.test(letters)) return -1;
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  const index = n - 1;
  return index < MAX_COLS ? index : -1;
}

export interface ParsedAddress {
  col: number;
  row: number;
  absCol: boolean;
  absRow: boolean;
}

const ADDRESS_PATTERN = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]+)$/;

/** Parses "A1", "$B$2", "aa10". Returns null if the text is not a valid in-range address. */
export function parseAddress(text: string): ParsedAddress | null {
  const match = ADDRESS_PATTERN.exec(text);
  if (!match) return null;
  const col = lettersToCol(match[2]!);
  const rowNumber = Number(match[4]);
  if (col < 0 || rowNumber < 1 || rowNumber > MAX_ROWS) return null;
  return { col, row: rowNumber - 1, absCol: match[1] === '$', absRow: match[3] === '$' };
}

export function formatAddress(row: number, col: number, absRow = false, absCol = false): string {
  return `${absCol ? '$' : ''}${colToLetters(col)}${absRow ? '$' : ''}${row + 1}`;
}
