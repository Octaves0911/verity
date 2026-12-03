import * as XLSX from 'xlsx';
import { evaluateSnapshot, isCalcError, type CalcValue } from '../calc/evaluate';
import { parseNamedRange } from '../calc/named';
import { cellEntries } from '../cells';
import { formulaFromJson } from '../formula/refs';
import { renderFormula } from '../formula/render';
import { createFormulaContext, type SheetLayout } from '../formula/types';
import { loadSheet } from '../sheets';
import { getTyped, type ObjectStore } from '../store';
import type { Hash } from '../types';
import { getSnapshot, toCellData } from '../workbook';

export interface ExportReport {
  /** Sheets whose names had to change to be valid in Excel. */
  renamedSheets: Array<{ from: string; to: string }>;
  /** Named ranges left out because they point at deleted rows, columns or sheets. */
  skippedNames: string[];
}

export interface XlsxExport {
  bytes: Uint8Array;
  report: ExportReport;
}

const ERROR_CODE: Record<string, number> = {
  '#NULL!': 0x00,
  '#DIV/0!': 0x07,
  '#VALUE!': 0x0f,
  '#REF!': 0x17,
  '#NAME?': 0x1d,
  '#NUM!': 0x24,
  '#N/A': 0x2a,
};

const EXCEL_MAX_SHEET_NAME = 31;

/** Excel sheet names: 1 to 31 characters, none of []:*?/\, no leading or trailing apostrophe, unique. */
export function excelSheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let base = name
      .replace(/[[\]:*?/\\]/g, '_')
      .replace(/^'+|'+$/g, '')
      .trim();
    if (base === '') base = 'Sheet';
    if (base.toLowerCase() === 'history') base = 'History_';
    base = base.slice(0, EXCEL_MAX_SHEET_NAME);
    let candidate = base;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      candidate = base.slice(0, EXCEL_MAX_SHEET_NAME - suffix.length) + suffix;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/**
 * In OOXML text, `_xHHHH_` is an escape for a character, so literal text of that shape must have
 * its underscore escaped as `_x005F_`. SheetJS does not do this, which would turn a user's text
 * "_x0041_" into "A" when the file is opened.
 */
export function escapeOoxmlText(text: string): string {
  return text.replace(/_(x[0-9A-Fa-f]{4})_/g, '_x005F_$1_');
}

function toExcelCell(value: CalcValue): XLSX.CellObject {
  if (isCalcError(value)) return { t: 'e', v: ERROR_CODE[value.error] ?? ERROR_CODE['#VALUE!']! };
  if (typeof value === 'number') return { t: 'n', v: value };
  if (typeof value === 'boolean') return { t: 'b', v: value };
  return { t: 's', v: escapeOoxmlText(value ?? '') };
}

/**
 * Writes a snapshot as an .xlsx file. Formulas are written as formulas, together with the values
 * Verity calculated, so the file shows numbers even before Excel recalculates.
 * To export an older version, pass that commit's snapshot.
 */
export function exportXlsx(store: ObjectStore, snapshotHash: Hash): XlsxExport {
  const snapshot = getSnapshot(store, snapshotHash);
  const sheets = snapshot.sheetOrder.map((id) => loadSheet(store, snapshot.sheets[id]!));
  const names = excelSheetNames(sheets.map((s) => s.name));
  const layouts: SheetLayout[] = sheets.map((sheet, i) => ({
    id: sheet.id,
    name: names[i]!,
    rows: sheet.rows,
    cols: sheet.cols,
  }));
  const evaluation = evaluateSnapshot(store, snapshotHash);
  const report: ExportReport = {
    renamedSheets: sheets
      .map((sheet, i) => ({ from: sheet.name, to: names[i]! }))
      .filter((entry) => entry.from !== entry.to),
    skippedNames: [],
  };

  const wb = XLSX.utils.book_new();
  sheets.forEach((sheet, i) => {
    const ctx = createFormulaContext(layouts, sheet.id);
    const rowIndex = new Map(sheet.rows.map((id, r) => [id, r]));
    const colIndex = new Map(sheet.cols.map((id, c) => [id, c]));
    const ws: XLSX.WorkSheet = {};
    for (const { rowId, colId, hash } of cellEntries(store, sheet.buckets)) {
      const r = rowIndex.get(rowId);
      const c = colIndex.get(colId);
      if (r === undefined || c === undefined) continue;
      const data = toCellData(getTyped(store, hash, 'cell'));
      let cell: XLSX.CellObject;
      if (data.formula !== undefined) {
        cell = toExcelCell(evaluation.getValue(sheet.id, rowId, colId));
        try {
          cell.f = escapeOoxmlText(renderFormula(formulaFromJson(data.formula), ctx).slice(1));
        } catch {
          cell = { t: 'e', v: ERROR_CODE['#VALUE!']! };
        }
      } else if (data.value === null) {
        cell = { t: 'z' };
      } else {
        cell = toExcelCell(data.value);
      }
      if (data.format !== undefined) cell.z = data.format;
      if (data.note !== undefined) {
        const comments = [{ a: 'Verity', t: escapeOoxmlText(data.note) }] as XLSX.Comments;
        comments.hidden = true;
        cell.c = comments;
      }
      ws[XLSX.utils.encode_cell({ r, c })] = cell;
    }
    ws['!ref'] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(sheet.rows.length, 1) - 1, c: Math.max(sheet.cols.length, 1) - 1 },
    });
    XLSX.utils.book_append_sheet(wb, ws, names[i]!);
  });

  const definedNames: XLSX.DefinedName[] = [];
  const firstSheet = layouts[0];
  for (const [name, json] of Object.entries(snapshot.namedRanges)) {
    const def = parseNamedRange(json);
    if (!def || !firstSheet) {
      report.skippedNames.push(name);
      continue;
    }
    if (def.kind === 'value') {
      const v = def.value;
      const ref =
        typeof v === 'string'
          ? `"${v.replace(/"/g, '""')}"`
          : typeof v === 'boolean'
            ? v
              ? 'TRUE'
              : 'FALSE'
            : String(v ?? 0);
      definedNames.push({ Name: name, Ref: ref });
      continue;
    }
    const text = renderFormula(
      {
        t: 'range',
        sheet: def.sheet,
        from: { ...def.from, absRow: true, absCol: true },
        to: { ...def.to, absRow: true, absCol: true },
      },
      createFormulaContext(layouts, firstSheet.id),
    ).slice(1);
    if (text.includes('#REF!')) report.skippedNames.push(name);
    else definedNames.push({ Name: name, Ref: text });
  }
  if (definedNames.length > 0) wb.Workbook = { ...(wb.Workbook ?? {}), Names: definedNames };
  wb.Props = { Application: 'Verity' } as XLSX.FullProperties;

  // Shared strings: SheetJS reads escaped text back correctly from the string table, not inline.
  const out = XLSX.write(wb, {
    type: 'array',
    bookType: 'xlsx',
    compression: true,
    bookSST: true,
  }) as ArrayBuffer;
  return { bytes: new Uint8Array(out), report };
}
