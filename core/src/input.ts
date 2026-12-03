import { formulaFromJson, formulaToJson } from './formula/refs';
import { parseFormula } from './formula/parser';
import { renderFormula } from './formula/render';
import type { FormulaContext } from './formula/types';
import type { CellData } from './types';

export type CellInputResult =
  { ok: true; cell: CellData | null } | { ok: false; error: string; position: number };

const NUMBER = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const GROUPED = /^[+-]?[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?$/;

/**
 * Turns what a person typed into a cell into cell data, keeping the cell's format and note.
 *  - "" clears the value
 *  - "=..." is a formula (syntax errors are returned, not stored)
 *  - numbers, including "1,234.5", "-3" and "12%"
 *  - TRUE / FALSE
 *  - a leading apostrophe forces text: "'00123" stays "00123"
 *  - anything else is text
 */
export function parseCellInput(
  text: string,
  ctx: FormulaContext,
  existing: CellData | null = null,
): CellInputResult {
  const keep: Partial<CellData> = {};
  if (existing?.format !== undefined) keep.format = existing.format;
  if (existing?.note !== undefined) keep.note = existing.note;
  const done = (cell: CellData): CellInputResult => {
    const out = { ...cell, ...keep };
    const empty =
      out.value === null &&
      out.formula === undefined &&
      out.format === undefined &&
      out.note === undefined;
    return { ok: true, cell: empty ? null : out };
  };

  if (text.startsWith("'")) return done({ value: text.slice(1) });
  const trimmed = text.trim();
  if (trimmed === '') return done({ value: null });

  if (trimmed.startsWith('=') && trimmed.length > 1) {
    const parsed = parseFormula(trimmed, ctx);
    if (!parsed.ok) return { ok: false, error: parsed.error, position: parsed.position };
    return done({ value: null, formula: formulaToJson(parsed.ast) });
  }
  if (NUMBER.test(trimmed)) return done({ value: Number(trimmed) });
  if (GROUPED.test(trimmed)) return done({ value: Number(trimmed.replace(/,/g, '')) });
  if (/%$/.test(trimmed) && NUMBER.test(trimmed.slice(0, -1).trim())) {
    if (keep.format === undefined) keep.format = '0%';
    return done({ value: Number(trimmed.slice(0, -1).trim()) / 100 });
  }
  if (/^true$/i.test(trimmed)) return done({ value: true });
  if (/^false$/i.test(trimmed)) return done({ value: false });
  return done({ value: text });
}

/** What the formula bar shows for a cell: the formula text, or the value as typed. */
export function cellInputText(cell: CellData | null | undefined, ctx: FormulaContext): string {
  if (!cell) return '';
  if (cell.formula !== undefined) {
    try {
      return renderFormula(formulaFromJson(cell.formula), ctx);
    } catch {
      return '=#VALUE!';
    }
  }
  const value = cell.value;
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return String(value);
  // Text that would be read as something else is shown with the apostrophe that keeps it text.
  const reparsed = parseCellInput(value, ctx);
  return reparsed.ok && reparsed.cell?.value === value && reparsed.cell.formula === undefined
    ? value
    : `'${value}`;
}
