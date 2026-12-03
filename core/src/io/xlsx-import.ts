import * as XLSX from 'xlsx';
import { buildDependencyGraph, addrKey } from '../calc/dependencies';
import { evaluateSnapshot, isCalcError, type CalcValue } from '../calc/evaluate';
import { isValidName, namedRangeToJson } from '../calc/named';
import type { Json } from '../canonical';
import { lettersToCol, MAX_ROWS, parseAddress } from '../formula/address';
import { unsupportedFunctions } from '../formula/functions';
import { parseFormula } from '../formula/parser';
import { formulaToJson } from '../formula/refs';
import { tokenize } from '../formula/tokenizer';
import { createFormulaContext, type FormulaContext } from '../formula/types';
import { newId as defaultNewId } from '../ids';
import { MemoryObjectStore } from '../store';
import type { CellData, SheetData, WorkbookData } from '../types';
import { cellKey, writeWorkbook } from '../workbook';
import {
  DEFAULT_LIMITS,
  ImportError,
  MIN_GRID_COLS,
  MIN_GRID_ROWS,
  ReportBuilder,
  type ImportLimits,
  type ImportReport,
} from './report';
import { readZipDirectory } from './zip';

export interface ImportOptions {
  limits?: Partial<ImportLimits>;
  newId?: () => string;
  /**
   * Recalculate after import and report formulas whose result differs from the value saved in
   * the file. Default true.
   */
  verifyCalculation?: boolean;
}

export interface ImportResult {
  workbook: WorkbookData;
  report: ImportReport;
}

const ERROR_TEXT: Record<number, string> = {
  0x00: '#NULL!',
  0x07: '#DIV/0!',
  0x0f: '#VALUE!',
  0x17: '#REF!',
  0x1d: '#NAME?',
  0x24: '#NUM!',
  0x2a: '#N/A',
};
const KNOWN_ERRORS = new Set(Object.values(ERROR_TEXT));

/** Excel stores dates as days since 1899-12-30. */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

interface RawCell {
  r: number;
  c: number;
  cell: XLSX.CellObject;
}

interface RawSheet {
  name: string;
  cells: RawCell[];
  usedRows: number;
  usedCols: number;
  hiddenRows: number;
  hiddenCols: number;
  merges: number;
  truncatedFrom: number | null;
}

function cachedValue(cell: XLSX.CellObject): CalcValue {
  switch (cell.t) {
    case 'n':
      return typeof cell.v === 'number' ? cell.v : null;
    case 's':
      return typeof cell.v === 'string' ? cell.v : null;
    case 'b':
      return cell.v === true;
    case 'e':
      return {
        error: ERROR_TEXT[cell.v as number] ?? (typeof cell.w === 'string' ? cell.w : '#VALUE!'),
      };
    case 'd':
      return cell.v instanceof Date ? (cell.v.getTime() - EXCEL_EPOCH_MS) / 86_400_000 : null;
    default:
      return null;
  }
}

/**
 * A cell's comments as one note. Only the text is kept: Excel already writes the author's name
 * into the text of a note, and adding it again would change the note on every round trip.
 */
function noteOf(cell: XLSX.CellObject): string | undefined {
  if (!cell.c || cell.c.length === 0) return undefined;
  const parts = cell.c.map((comment) => comment.t ?? '').filter((text) => text.trim().length > 0);
  return parts.length > 0 ? parts.join('\n') : undefined;
}

/**
 * How far each sheet's formulas reach: the largest row and column any formula points at, by
 * sheet name (lower case). Sheets are made at least this big so every reference resolves.
 */
function referenceExtents(sheets: RawSheet[]): Map<string, { rows: number; cols: number }> {
  const extents = new Map<string, { rows: number; cols: number }>();
  const grow = (sheet: string, rows: number, cols: number) => {
    const key = sheet.toLowerCase();
    const current = extents.get(key) ?? { rows: 0, cols: 0 };
    extents.set(key, { rows: Math.max(current.rows, rows), cols: Math.max(current.cols, cols) });
  };
  for (const sheet of sheets) {
    for (const { cell } of sheet.cells) {
      if (typeof cell.f !== 'string') continue;
      let tokens;
      try {
        tokens = tokenize(cell.f);
      } catch {
        continue;
      }
      let rangeSheet: string | null = null;
      tokens.forEach((token, i) => {
        const prev = tokens[i - 1];
        const qualifier =
          prev?.kind === 'bang' &&
          (tokens[i - 2]?.kind === 'ident' || tokens[i - 2]?.kind === 'qname')
            ? tokens[i - 2]!.text
            : prev?.kind === 'colon' && rangeSheet !== null
              ? rangeSheet
              : null;
        const target = qualifier ?? sheet.name;
        if (token.kind === 'cell') {
          const address = parseAddress(token.text);
          if (address) grow(target, address.row + 1, address.col + 1);
          rangeSheet = target;
        } else if (token.kind === 'colrange') {
          const cols = token.text.split(':').map((part) => lettersToCol(part.replace('$', '')) + 1);
          grow(target, 0, Math.max(...cols));
          rangeSheet = null;
        } else if (token.kind === 'rowrange') {
          const rows = token.text.split(':').map((part) => Number(part.replace('$', '')));
          grow(target, Math.min(Math.max(...rows), MAX_ROWS), 0);
          rangeSheet = null;
        } else if (token.kind !== 'colon') {
          rangeSheet = null;
        }
      });
    }
  }
  return extents;
}

function readRawSheet(
  name: string,
  ws: XLSX.WorkSheet,
  limits: ImportLimits,
  counter: { cells: number },
): RawSheet {
  const cells: RawCell[] = [];
  let usedRows = 0;
  let usedCols = 0;
  for (const address of Object.keys(ws)) {
    if (address.startsWith('!')) continue;
    const cell = ws[address] as XLSX.CellObject;
    const { r, c } = XLSX.utils.decode_cell(address);
    if (r >= limits.maxRows || c >= limits.maxCols) continue;
    if (cell.t === 'z' && !cell.c && typeof cell.f !== 'string') continue;
    counter.cells++;
    if (counter.cells > limits.maxCells) {
      throw new ImportError(
        'TOO_MANY_CELLS',
        `The file has more than ${limits.maxCells.toLocaleString('en-US')} cells, which is the limit`,
      );
    }
    cells.push({ r, c, cell });
    usedRows = Math.max(usedRows, r + 1);
    usedCols = Math.max(usedCols, c + 1);
  }
  const fullRef = ws['!fullref'] ? XLSX.utils.decode_range(ws['!fullref']) : null;
  return {
    name,
    cells,
    usedRows,
    usedCols,
    hiddenRows: (ws['!rows'] ?? []).filter((row) => row?.hidden).length,
    hiddenCols: (ws['!cols'] ?? []).filter((col) => col?.hidden).length,
    merges: (ws['!merges'] ?? []).length,
    truncatedFrom: fullRef && fullRef.e.r + 1 > limits.maxRows ? fullRef.e.r + 1 : null,
  };
}

const PART_CHECKS: Array<{
  test: (name: string) => boolean;
  kind: Parameters<ReportBuilder['add']>[0]['kind'];
  severity: 'info' | 'warning';
  message: string;
}> = [
  {
    test: (n) => /(^|\/)vbaProject\.bin$/i.test(n),
    kind: 'macros-removed',
    severity: 'warning',
    message: 'Macros were removed. Verity never runs code from imported files.',
  },
  {
    test: (n) => /^xl\/charts\//i.test(n),
    kind: 'charts-dropped',
    severity: 'warning',
    message: 'Charts are not supported yet and were not imported. The data they plot is kept.',
  },
  {
    test: (n) => /^xl\/(pivotTables|pivotCache)\//i.test(n),
    kind: 'pivot-tables-dropped',
    severity: 'warning',
    message:
      'Pivot tables were not imported. Their source data and the values they show are kept as plain cells.',
  },
  {
    test: (n) => /^xl\/media\//i.test(n),
    kind: 'images-dropped',
    severity: 'info',
    message: 'Images were not imported.',
  },
  {
    test: (n) => /^xl\/tables\//i.test(n),
    kind: 'tables-converted',
    severity: 'info',
    message: 'Excel tables were imported as plain cells (table styling and filters are not kept).',
  },
  {
    test: (n) => /^xl\/connections\.xml$/i.test(n),
    kind: 'data-connections-removed',
    severity: 'warning',
    message: 'External data connections were removed. Their last saved values are kept.',
  },
];

/** Imports an Excel workbook (.xlsx or .xlsm). Nothing in the file is executed. */
export function importXlsx(bytes: Uint8Array, options: ImportOptions = {}): ImportResult {
  const limits: ImportLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const newId = options.newId ?? defaultNewId;
  const report = new ReportBuilder();

  if (bytes.length > limits.maxFileBytes) {
    throw new ImportError(
      'FILE_TOO_LARGE',
      `The file is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is ${(limits.maxFileBytes / 1048576).toFixed(0)} MB`,
    );
  }
  const parts = readZipDirectory(bytes);
  const unpacked = parts.reduce((sum, part) => sum + part.uncompressedSize, 0);
  if (unpacked > limits.maxUnpackedBytes) {
    throw new ImportError(
      'SUSPICIOUS_COMPRESSION',
      'The file unpacks to far more data than its size suggests, so it was not opened',
    );
  }
  for (const check of PART_CHECKS) {
    if (parts.some((part) => check.test(part.name))) {
      report.add({ kind: check.kind, severity: check.severity, message: check.message });
    }
  }

  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, {
      type: 'array',
      cellFormula: true,
      cellNF: true,
      cellStyles: true,
      cellDates: false,
      bookFiles: true,
      bookVBA: false,
      sheetRows: limits.maxRows,
    });
  } catch (error) {
    throw new ImportError(
      'CORRUPT_FILE',
      `The file could not be read: ${(error as Error).message}`,
    );
  }

  scanSheetXml(wb, report);

  /* Pass 1: raw cells and sizes */
  const counter = { cells: 0 };
  const raw = wb.SheetNames.map((name) => readRawSheet(name, wb.Sheets[name]!, limits, counter));
  const extents = referenceExtents(raw);

  const sheets: SheetData[] = raw.map((sheet) => {
    const reach = extents.get(sheet.name.toLowerCase()) ?? { rows: 0, cols: 0 };
    const rows = Math.min(limits.maxRows, Math.max(MIN_GRID_ROWS, sheet.usedRows, reach.rows));
    const cols = Math.min(limits.maxCols, Math.max(MIN_GRID_COLS, sheet.usedCols, reach.cols));
    return {
      id: newId(),
      name: sheet.name,
      rows: Array.from({ length: rows }, () => newId()),
      cols: Array.from({ length: cols }, () => newId()),
      cells: {},
    };
  });

  wb.SheetNames.forEach((name, i) => {
    const sheet = raw[i]!;
    const meta = wb.Workbook?.Sheets?.[i];
    if (meta?.Hidden) {
      report.add({
        kind: 'hidden-sheet',
        severity: 'info',
        sheet: name,
        message: `Sheet "${name}" was hidden in Excel and is shown in Verity.`,
      });
    }
    if (sheet.hiddenRows > 0) {
      report.add({
        kind: 'hidden-rows',
        severity: 'info',
        sheet: name,
        message: `${sheet.hiddenRows} hidden row(s) in "${name}" are shown.`,
      });
    }
    if (sheet.hiddenCols > 0) {
      report.add({
        kind: 'hidden-columns',
        severity: 'info',
        sheet: name,
        message: `${sheet.hiddenCols} hidden column(s) in "${name}" are shown.`,
      });
    }
    if (sheet.merges > 0) {
      report.add({
        kind: 'merged-cells',
        severity: 'info',
        sheet: name,
        message: `${sheet.merges} merged area(s) in "${name}" were unmerged. Each keeps its value in the top-left cell.`,
      });
    }
    if (sheet.truncatedFrom !== null) {
      report.add({
        kind: 'rows-beyond-limit',
        severity: 'warning',
        sheet: name,
        message: `"${name}" reaches row ${sheet.truncatedFrom.toLocaleString('en-US')}; rows after ${limits.maxRows.toLocaleString('en-US')} were not imported.`,
      });
    }
  });

  /* Pass 2: cell contents */
  const cached: Array<{ sheet: number; r: number; c: number; value: CalcValue; text: string }> = [];
  let formulaCount = 0;
  raw.forEach((rawSheet, i) => {
    const sheet = sheets[i]!;
    const ctx: FormulaContext = createFormulaContext(sheets, sheet.id);
    for (const { r, c, cell } of rawSheet.cells) {
      const address = XLSX.utils.encode_cell({ r, c });
      const data = convertCell(cell, ctx, rawSheet.name, address, report);
      if (!data) continue;
      if (data.formula !== undefined) {
        formulaCount++;
        if (typeof cell.f === 'string') {
          cached.push({ sheet: i, r, c, value: cachedValue(cell), text: cell.f });
        }
      }
      sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[c]!)] = data;
    }
  });

  const namedRanges = importNames(wb, sheets, report);
  const workbook: WorkbookData = { sheets, namedRanges, settings: {} };

  if (options.verifyCalculation !== false && cached.length > 0) {
    verifyCachedValues(workbook, cached, report);
  }

  return {
    workbook,
    report: report.build({
      format: 'xlsx',
      sheetCount: sheets.length,
      cellCount: counter.cells,
      formulaCount,
    }),
  };
}

function convertCell(
  cell: XLSX.CellObject,
  ctx: FormulaContext,
  sheetName: string,
  address: string,
  report: ReportBuilder,
): CellData | null {
  const data: CellData = { value: null };
  const format = typeof cell.z === 'string' && cell.z !== 'General' ? cell.z : undefined;
  if (format) data.format = format;
  const note = noteOf(cell);
  if (note) data.note = note;

  if (typeof cell.f === 'string' && cell.f.trim() !== '') {
    const text = cell.f;
    const parsed = parseFormula(text, ctx);
    if (parsed.ok) {
      data.formula = formulaToJson(parsed.ast);
      const missing = unsupportedFunctions(parsed.ast);
      if (missing.length > 0) {
        report.add({
          kind: 'unsupported-function',
          severity: 'warning',
          sheet: sheetName,
          cell: address,
          detail: `=${text}`,
          message: `Uses ${missing.join(', ')}, which Verity cannot calculate yet. The formula is kept and shows #NAME?.`,
        });
      }
      if (cell.F) {
        report.add({
          kind: 'array-formula',
          severity: 'warning',
          sheet: sheetName,
          cell: address,
          detail: `=${text}`,
          message: 'Array formula imported as an ordinary formula; its result may differ.',
        });
      }
      return data;
    }
    // Keep what Excel last calculated, and say why the formula was not kept.
    const kind = /\[\d+\]/.test(text)
      ? 'external-link'
      : /[A-Za-z_][A-Za-z0-9_.]*\[|\[#/.test(text)
        ? 'structured-reference'
        : 'formula-not-supported';
    const message = {
      'external-link':
        'Points into another workbook. The last saved value was kept instead of the formula.',
      'structured-reference':
        'Refers to a table column. The last saved value was kept instead of the formula.',
      'formula-not-supported': `Formula could not be read (${parsed.error}). The last saved value was kept.`,
    }[kind];
    report.add({
      kind,
      severity: 'warning',
      sheet: sheetName,
      cell: address,
      detail: `=${text}`,
      message,
    });
    return withCachedValue(data, cachedValue(cell));
  }

  if (cell.t === 'e') {
    const value = cachedValue(cell);
    report.add({
      kind: 'error-value',
      severity: 'info',
      sheet: sheetName,
      cell: address,
      message:
        'This cell holds an error value; it was imported as a formula that returns that error.',
    });
    return withCachedValue(data, value);
  }
  return withCachedValue(data, cachedValue(cell));
}

function withCachedValue(data: CellData, value: CalcValue): CellData | null {
  if (isCalcError(value)) {
    const error = KNOWN_ERRORS.has(value.error) ? value.error : '#VALUE!';
    return { ...data, value: null, formula: { t: 'err', v: error } };
  }
  const out: CellData = { ...data, value };
  return out.value === null && out.format === undefined && out.note === undefined ? null : out;
}

function scanSheetXml(wb: XLSX.WorkBook, report: ReportBuilder): void {
  const files = (wb as unknown as { files?: Record<string, { content?: unknown }> }).files ?? {};
  const decoder = new TextDecoder();
  let validation = 0;
  let conditional = 0;
  for (const [path, file] of Object.entries(files)) {
    if (!/^\/?xl\/worksheets\/[^/]+\.xml$/i.test(path)) continue;
    const content = file?.content;
    const text =
      typeof content === 'string'
        ? content
        : content instanceof Uint8Array
          ? decoder.decode(content)
          : Array.isArray(content)
            ? decoder.decode(Uint8Array.from(content as number[]))
            : '';
    if (text.includes('<dataValidations') || text.includes(':dataValidations')) validation++;
    if (text.includes('<conditionalFormatting') || text.includes(':conditionalFormatting'))
      conditional++;
  }
  if (validation > 0) {
    report.add({
      kind: 'data-validation-dropped',
      severity: 'info',
      message: `Data validation rules on ${validation} sheet(s) were not imported.`,
    });
  }
  if (conditional > 0) {
    report.add({
      kind: 'conditional-formatting-dropped',
      severity: 'info',
      message: `Conditional formatting on ${conditional} sheet(s) was not imported.`,
    });
  }
}

function importNames(
  wb: XLSX.WorkBook,
  sheets: SheetData[],
  report: ReportBuilder,
): Record<string, Json> {
  const out: Record<string, Json> = {};
  const seen = new Set<string>();
  const defined = wb.Workbook?.Names ?? [];
  // Workbook-wide names first, so a sheet-level name never hides one.
  const ordered = [...defined].sort(
    (a, b) => Number(a.Sheet !== undefined) - Number(b.Sheet !== undefined),
  );
  for (const name of ordered) {
    const label = name.Name;
    if (!label || label.startsWith('_xlnm.') || label.startsWith('_xlfn.')) continue;
    const skip = (why: string) =>
      report.add({
        kind: 'named-range-skipped',
        severity: 'warning',
        detail: name.Ref,
        message: `Named range "${label}" was not imported: ${why}.`,
      });
    if (!isValidName(label)) {
      skip('the name is not valid in Verity');
      continue;
    }
    if (seen.has(label.toLowerCase())) {
      skip('another range already uses this name (sheet-level names are imported workbook-wide)');
      continue;
    }
    const ref = (name.Ref ?? '').trim();
    const constant = Number(ref);
    if (ref !== '' && Number.isFinite(constant) && /^-?[0-9.eE+-]+$/.test(ref)) {
      define(out, label, namedRangeToJson({ kind: 'value', value: constant }));
      seen.add(label.toLowerCase());
      continue;
    }
    if (/^"(?:[^"]|"")*"$/.test(ref)) {
      define(
        out,
        label,
        namedRangeToJson({ kind: 'value', value: ref.slice(1, -1).replace(/""/g, '"') }),
      );
      seen.add(label.toLowerCase());
      continue;
    }
    const scope = name.Sheet !== undefined ? sheets[name.Sheet] : sheets[0];
    if (!scope) {
      skip('it belongs to a sheet that does not exist');
      continue;
    }
    const parsed = parseFormula(ref, createFormulaContext(sheets, scope.id));
    if (!parsed.ok) {
      skip(`its definition could not be read (${parsed.error})`);
      continue;
    }
    const ast = parsed.ast;
    if (ast.t === 'ref' || ast.t === 'range') {
      const from =
        ast.t === 'ref' ? { row: ast.row, col: ast.col } : { row: ast.from.row, col: ast.from.col };
      const to = ast.t === 'ref' ? from : { row: ast.to.row, col: ast.to.col };
      define(
        out,
        label,
        namedRangeToJson({ kind: 'range', sheet: ast.sheet ?? scope.id, from, to }),
      );
      seen.add(label.toLowerCase());
    } else {
      skip('only cells, ranges and constants are supported');
    }
  }
  return out;
}

function define(target: Record<string, Json>, key: string, value: Json): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

const VALUE_TOLERANCE = 1e-9;

function sameCalc(a: CalcValue, b: CalcValue): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= VALUE_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (isCalcError(a) && isCalcError(b)) {
    // Excel has no code for some engine errors (#CYCLE!, #ERROR!), so it saves another one.
    return a.error === b.error || !KNOWN_ERRORS.has(a.error) || !KNOWN_ERRORS.has(b.error);
  }
  // Excel saves an empty result as an empty string or nothing; both mean blank.
  const blank = (v: CalcValue) => v === null || v === '';
  if (blank(a) && blank(b)) return true;
  return a === b;
}

function showValue(value: CalcValue): string {
  if (isCalcError(value)) return value.error;
  if (value === null) return '(blank)';
  return typeof value === 'string' ? `"${value}"` : String(value);
}

function verifyCachedValues(
  workbook: WorkbookData,
  cached: Array<{ sheet: number; r: number; c: number; value: CalcValue; text: string }>,
  report: ReportBuilder,
): void {
  const store = new MemoryObjectStore();
  const snapshot = writeWorkbook(store, workbook);
  const evaluation = evaluateSnapshot(store, snapshot);
  const graph = buildDependencyGraph(store, snapshot);
  const volatile = new Set(graph.volatileCells().map(addrKey));
  for (const key of graph.dependentsOf(graph.volatileCells()).keys()) volatile.add(key);

  for (const entry of cached) {
    const sheet = workbook.sheets[entry.sheet]!;
    const addr = { sheet: sheet.id, row: sheet.rows[entry.r]!, col: sheet.cols[entry.c]! };
    if (volatile.has(addrKey(addr))) continue;
    const got = evaluation.getValue(addr.sheet, addr.row, addr.col);
    if (sameCalc(entry.value, got)) continue;
    report.add({
      kind: 'value-differs',
      severity: 'warning',
      sheet: sheet.name,
      cell: XLSX.utils.encode_cell({ r: entry.r, c: entry.c }),
      detail: `=${entry.text}`,
      message: `Excel saved ${showValue(entry.value)}; Verity calculates ${showValue(got)}.`,
    });
  }
}
