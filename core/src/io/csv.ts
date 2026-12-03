import { evaluateSnapshot, isCalcError, type CalcValue } from '../calc/evaluate';
import { newId as defaultNewId } from '../ids';
import type { ObjectStore } from '../store';
import type { CellValue, Hash, SheetId, WorkbookData } from '../types';
import { cellKey, getSnapshot } from '../workbook';
import {
  DEFAULT_LIMITS,
  ImportError,
  MIN_GRID_COLS,
  MIN_GRID_ROWS,
  ReportBuilder,
  type ImportLimits,
} from './report';
import type { ImportResult } from './xlsx-import';

const DELIMITERS = [',', ';', '\t', '|'] as const;

/** Picks the delimiter that appears most often (outside quotes) in the first line. */
export function detectDelimiter(text: string): string {
  const counts = new Map<string, number>(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  let best: string = ',';
  for (const d of DELIMITERS) if (counts.get(d)! > counts.get(best)!) best = d;
  return best;
}

/** RFC 4180 parsing: quoted fields, doubled quotes, and line breaks inside quotes. */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        field += ch;
      }
      i++;
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else {
      field += ch;
    }
    i++;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;
/** Text that spreadsheet apps would run as a formula. Our CSV export protects it with a leading '. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Turns CSV text into a typed value. Conservative on purpose: "00123" and "1/2/2020" stay text,
 * and text starting with "=" is never treated as a formula.
 */
export function inferCsvValue(text: string): CellValue {
  if (text === '') return null;
  if (NUMBER.test(text)) {
    const n = Number(text);
    if (Number.isFinite(n)) return n;
  }
  if (/^true$/i.test(text)) return true;
  if (/^false$/i.test(text)) return false;
  // Undo the protection that our own CSV export adds.
  if (text.startsWith("'") && FORMULA_START.test(text.slice(1))) return text.slice(1);
  return text;
}

export interface CsvImportOptions {
  sheetName?: string;
  delimiter?: string;
  limits?: Partial<ImportLimits>;
  newId?: () => string;
}

/** Imports CSV (or TSV) text as a one-sheet workbook. */
export function importCsv(text: string, options: CsvImportOptions = {}): ImportResult {
  const limits: ImportLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const newId = options.newId ?? defaultNewId;
  const report = new ReportBuilder();
  if (text.length > limits.maxFileBytes) {
    throw new ImportError('FILE_TOO_LARGE', 'The file is larger than the import limit');
  }
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows = parseCsv(clean, options.delimiter ?? detectDelimiter(clean));
  if (rows.length > limits.maxRows) {
    throw new ImportError(
      'TOO_MANY_CELLS',
      `The file has more than ${limits.maxRows.toLocaleString('en-US')} rows`,
    );
  }
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (width > limits.maxCols) {
    throw new ImportError(
      'TOO_MANY_CELLS',
      `The file has more than ${limits.maxCols.toLocaleString('en-US')} columns`,
    );
  }

  const sheet = {
    id: newId(),
    name: options.sheetName ?? 'Sheet1',
    rows: Array.from({ length: Math.max(MIN_GRID_ROWS, rows.length) }, () => newId()),
    cols: Array.from({ length: Math.max(MIN_GRID_COLS, width) }, () => newId()),
    cells: {} as WorkbookData['sheets'][number]['cells'],
  };
  let cellCount = 0;
  rows.forEach((row, r) => {
    row.forEach((field, c) => {
      const value = inferCsvValue(field);
      if (value === null) return;
      if (++cellCount > limits.maxCells) {
        throw new ImportError(
          'TOO_MANY_CELLS',
          `The file has more than ${limits.maxCells.toLocaleString('en-US')} cells`,
        );
      }
      if (typeof value === 'string' && value.startsWith('=') && field === value) {
        report.add({
          kind: 'csv-formula-as-text',
          severity: 'info',
          sheet: sheet.name,
          cell: `R${r + 1}C${c + 1}`,
          message: 'Text starting with "=" was imported as text, not as a formula.',
        });
      }
      sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[c]!)] = { value };
    });
  });

  return {
    workbook: { sheets: [sheet], namedRanges: {}, settings: {} },
    report: report.build({ format: 'csv', sheetCount: 1, cellCount, formulaCount: 0 }),
  };
}

export interface CsvExportOptions {
  /** Sheet to export. Default: the first sheet. */
  sheetId?: SheetId;
  delimiter?: string;
  /**
   * Prefix text that starts with =, +, -, @ with an apostrophe so spreadsheet apps do not run it
   * as a formula (CSV injection). Default true.
   */
  protectFormulas?: boolean;
}

export interface CsvExport {
  text: string;
  /** Number of values that were prefixed with an apostrophe. */
  protectedCount: number;
}

/**
 * Quotes a field when needed. Fields containing any common delimiter are quoted too, so that
 * delimiter detection on import cannot be misled by a value such as "a;b".
 */
function quote(field: string, delimiter: string): string {
  return /["\r\n,;\t|]/.test(field) || field.includes(delimiter) || field !== field.trim()
    ? `"${field.replace(/"/g, '""')}"`
    : field;
}

/** Writes the computed values of one sheet as CSV. Formulas are written as their results. */
export function exportCsv(
  store: ObjectStore,
  snapshotHash: Hash,
  options: CsvExportOptions = {},
): CsvExport {
  const snapshot = getSnapshot(store, snapshotHash);
  const sheetId = options.sheetId ?? snapshot.sheetOrder[0];
  if (sheetId === undefined || snapshot.sheets[sheetId] === undefined) {
    return { text: '', protectedCount: 0 };
  }
  const delimiter = options.delimiter ?? ',';
  const protect = options.protectFormulas !== false;
  const values = evaluateSnapshot(store, snapshotHash).values.get(sheetId) ?? [];

  const show = (value: CalcValue): string => {
    if (value === null) return '';
    if (isCalcError(value)) return value.error;
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
  };

  let lastRow = -1;
  let lastCol = -1;
  values.forEach((row, r) =>
    row.forEach((value, c) => {
      if (value !== null && value !== '') {
        lastRow = Math.max(lastRow, r);
        lastCol = Math.max(lastCol, c);
      }
    }),
  );

  let protectedCount = 0;
  const lines: string[] = [];
  for (let r = 0; r <= lastRow; r++) {
    const fields: string[] = [];
    for (let c = 0; c <= lastCol; c++) {
      const value = values[r]?.[c] ?? null;
      let text = show(value);
      if (protect && typeof value === 'string' && FORMULA_START.test(text)) {
        text = `'${text}`;
        protectedCount++;
      }
      fields.push(quote(text, delimiter));
    }
    lines.push(fields.join(delimiter));
  }
  return { text: lines.length > 0 ? lines.join('\r\n') + '\r\n' : '', protectedCount };
}
