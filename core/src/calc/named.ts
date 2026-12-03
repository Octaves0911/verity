import type { Json } from '../canonical';
import type { CellRef } from '../formula/types';
import type { CellValue, SheetId } from '../types';

/**
 * Definition of a named range, as stored in `SnapshotObject.namedRanges`.
 * Ranges point at row and column IDs, so they survive inserts, deletes and moves like formulas do.
 */
export type NamedRangeDef =
  | { kind: 'range'; sheet: SheetId; from: CellRef; to: CellRef }
  | { kind: 'value'; value: CellValue };

function asRef(json: Json | undefined): CellRef | null {
  if (json === null || json === undefined || typeof json !== 'object' || Array.isArray(json)) {
    return null;
  }
  const { row, col } = json as Record<string, Json>;
  return typeof row === 'string' && typeof col === 'string' ? { row, col } : null;
}

/** Reads a stored definition. Returns `null` for anything that is not a valid definition. */
export function parseNamedRange(json: Json): NamedRangeDef | null {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return null;
  const def = json as Record<string, Json>;
  if (def.kind === 'range' && typeof def.sheet === 'string') {
    const from = asRef(def.from);
    const to = asRef(def.to);
    return from && to ? { kind: 'range', sheet: def.sheet, from, to } : null;
  }
  if (def.kind === 'value') {
    const value = def.value;
    if (
      value === null ||
      typeof value === 'number' ||
      typeof value === 'string' ||
      typeof value === 'boolean'
    ) {
      return { kind: 'value', value };
    }
  }
  return null;
}

export function namedRangeToJson(def: NamedRangeDef): Json {
  return def as unknown as Json;
}

/** Names the formula engine accepts: not cell-like, no spaces. */
export function isValidName(name: string): boolean {
  return (
    name.length <= 255 &&
    name !== '__proto__' &&
    /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) &&
    !/^[A-Za-z]{1,3}[0-9]+$/.test(name) &&
    !/^(true|false)$/i.test(name) &&
    !/^[rc][0-9]*$/i.test(name)
  );
}
