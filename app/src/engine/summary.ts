import type { CellData, SheetLayout, WorkbookDiff } from '@verity/core';

/** What a set of unsaved changes contains, per sheet, for the "Save version" dialog. */
export interface SheetChangeSummary {
  sheetId: string;
  name: string;
  status: 'added' | 'removed' | 'changed';
  renamedFrom: string | null;
  cellsChanged: number;
  rowsInserted: number;
  rowsDeleted: number;
  colsInserted: number;
  colsDeleted: number;
  rowsMoved: number;
  colsMoved: number;
  /** Formulas replaced by typed-in numbers or text: worth a second look. */
  formulasOverwritten: number;
}

export interface ChangeSummary {
  empty: boolean;
  sheets: SheetChangeSummary[];
  namedRangesChanged: number;
  /** A message describing the change, to start from. */
  suggestedMessage: string;
  /** Guard rules these changes newly break, as sentences. */
  ruleWarnings?: string[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function show(cell: CellData | null, text: (cell: CellData) => string): string {
  if (cell === null) return 'blank';
  const t = text(cell);
  return t === '' ? 'blank' : t.length > 24 ? `${t.slice(0, 23)}…` : t;
}

function quoteSheet(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

/**
 * Summarizes a diff from the last saved version to the working tree.
 * `layouts` is the working tree's sheet layout (for addresses); `inputText` renders a cell the way
 * the formula bar does.
 */
export function summarizeChanges(
  diff: WorkbookDiff,
  layouts: SheetLayout[],
  inputText: (cell: CellData, sheetId: string) => string,
): ChangeSummary {
  const sheets: SheetChangeSummary[] = [];
  let single: { sheet: string; address: string; before: string; after: string } | null = null;
  let singleCount = 0;

  for (const change of diff.sheets) {
    const base: SheetChangeSummary = {
      sheetId: change.sheetId,
      name:
        change.kind === 'modified'
          ? (layouts.find((l) => l.id === change.sheetId)?.name ?? '')
          : change.sheet.name,
      status: change.kind === 'modified' ? 'changed' : change.kind,
      renamedFrom: null,
      cellsChanged: 0,
      rowsInserted: 0,
      rowsDeleted: 0,
      colsInserted: 0,
      colsDeleted: 0,
      rowsMoved: 0,
      colsMoved: 0,
      formulasOverwritten: 0,
    };
    if (change.kind === 'modified') {
      base.renamedFrom = change.name ? change.name.before : null;
      base.rowsInserted = change.rows?.inserted.length ?? 0;
      base.rowsDeleted = change.rows?.deleted.length ?? 0;
      base.rowsMoved = change.rows?.moved.length ?? 0;
      base.colsInserted = change.cols?.inserted.length ?? 0;
      base.colsDeleted = change.cols?.deleted.length ?? 0;
      base.colsMoved = change.cols?.moved.length ?? 0;
      const layout = layouts.find((l) => l.id === change.sheetId);
      for (const cell of change.cells) {
        if (cell.structural) continue;
        base.cellsChanged++;
        if (cell.fields.formula === 'removed') base.formulasOverwritten++;
        singleCount++;
        if (layout && singleCount === 1) {
          const r = layout.rows.indexOf(cell.rowId);
          const c = layout.cols.indexOf(cell.colId);
          single = {
            sheet: base.name,
            address: r >= 0 && c >= 0 ? `${colLetters(c)}${r + 1}` : '?',
            before: show(cell.before, (x) => inputText(x, change.sheetId)),
            after: show(cell.after, (x) => inputText(x, change.sheetId)),
          };
        }
      }
    }
    sheets.push(base);
  }
  sheets.sort((a, b) => a.name.localeCompare(b.name));

  const namedRangesChanged = diff.namedRanges.length;
  const empty =
    sheets.length === 0 &&
    namedRangesChanged === 0 &&
    diff.settings.length === 0 &&
    diff.sheetOrder === null;
  return {
    empty,
    sheets,
    namedRangesChanged,
    suggestedMessage: suggest(sheets, namedRangesChanged, singleCount === 1 ? single : null, diff),
  };
}

function suggest(
  sheets: SheetChangeSummary[],
  namedRangesChanged: number,
  single: { sheet: string; address: string; before: string; after: string } | null,
  diff: WorkbookDiff,
): string {
  const parts: string[] = [];
  const added = sheets.filter((s) => s.status === 'added');
  const removed = sheets.filter((s) => s.status === 'removed');
  const changed = sheets.filter((s) => s.status === 'changed');
  for (const s of added) parts.push(`Add sheet ${s.name}`);
  for (const s of removed) parts.push(`Delete sheet ${s.name}`);
  for (const s of changed)
    if (s.renamedFrom) parts.push(`Rename sheet ${s.renamedFrom} to ${s.name}`);

  const structure: string[] = [];
  const sum = (key: keyof SheetChangeSummary) =>
    changed.reduce((n, s) => n + (s[key] as number), 0);
  if (sum('rowsInserted')) structure.push(`insert ${plural(sum('rowsInserted'), 'row')}`);
  if (sum('rowsDeleted')) structure.push(`delete ${plural(sum('rowsDeleted'), 'row')}`);
  if (sum('colsInserted')) structure.push(`insert ${plural(sum('colsInserted'), 'column')}`);
  if (sum('colsDeleted')) structure.push(`delete ${plural(sum('colsDeleted'), 'column')}`);
  if (sum('rowsMoved') + sum('colsMoved')) structure.push('move rows or columns');

  const cells = sum('cellsChanged');
  const where = changed.filter(
    (s) =>
      s.cellsChanged > 0 ||
      s.rowsInserted + s.rowsDeleted + s.colsInserted + s.colsDeleted + s.rowsMoved + s.colsMoved >
        0,
  );
  const place =
    where.length === 1
      ? ` in ${where[0]!.name}`
      : where.length > 1
        ? ` across ${where.length} sheets`
        : '';

  if (cells === 1 && single && structure.length === 0) {
    parts.push(
      single.before === 'blank'
        ? `Set ${quoteSheet(single.sheet)}!${single.address} to ${single.after}`
        : single.after === 'blank'
          ? `Clear ${quoteSheet(single.sheet)}!${single.address}`
          : `Change ${quoteSheet(single.sheet)}!${single.address} from ${single.before} to ${single.after}`,
    );
  } else if (cells > 0 || structure.length > 0) {
    const edits = cells > 0 ? [`Edit ${plural(cells, 'cell')}`, ...structure] : structure;
    const text = edits.join(', ');
    parts.push(text.charAt(0).toUpperCase() + text.slice(1) + place);
  }
  if (namedRangesChanged) parts.push(`Update ${plural(namedRangesChanged, 'named range')}`);
  if (parts.length === 0 && diff.sheetOrder) parts.push('Reorder sheets');
  if (parts.length === 0) return diff.settings.length ? 'Update workbook settings' : 'No changes';
  return parts.join('; ');
}
