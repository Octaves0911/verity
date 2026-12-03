import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  createSequentialIdGenerator,
  evaluateSnapshot,
  exportXlsx,
  excelSheetNames,
  formulaFromJson,
  importFile,
  importXlsx,
  ImportError,
  MemoryObjectStore,
  renderFormula,
  createFormulaContext,
  setNamedRange,
  writeWorkbook,
  cellKey,
  type ImportResult,
  type WorkbookData,
} from '../src/index';
import { Model } from './calc-helpers';
import { buildXlsx, c, row } from './xlsx-fixtures';

const ids = () => createSequentialIdGenerator('I');

function cellAt(result: ImportResult, sheetIndex: number, address: string) {
  const sheet = result.workbook.sheets[sheetIndex]!;
  const { r, c: col } = XLSX.utils.decode_cell(address);
  return sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[col]!)];
}

function formulaText(
  result: ImportResult,
  sheetIndex: number,
  address: string,
): string | undefined {
  const cell = cellAt(result, sheetIndex, address);
  if (cell?.formula === undefined) return undefined;
  const ctx = createFormulaContext(result.workbook.sheets, result.workbook.sheets[sheetIndex]!.id);
  return renderFormula(formulaFromJson(cell.formula), ctx);
}

function valueAfterImport(result: ImportResult, sheetIndex: number, address: string) {
  const store = new MemoryObjectStore();
  const snap = writeWorkbook(store, result.workbook);
  const sheet = result.workbook.sheets[sheetIndex]!;
  const { r, c: col } = XLSX.utils.decode_cell(address);
  return evaluateSnapshot(store, snap).getValue(sheet.id, sheet.rows[r]!, sheet.cols[col]!);
}

const kinds = (result: ImportResult) => Object.keys(result.report.issueCounts).sort();

/** A small model the way Excel saves it: shared strings, a shared formula, comments-free. */
function runwayFixture(extra: Partial<Parameters<typeof buildXlsx>[0]> = {}) {
  return buildXlsx({
    sharedStrings: ['Month', 'Cash', 'Burn', 'Runway'],
    sheets: [
      {
        name: 'Runway',
        sheetData: [
          row(1, [c.s('A1', 0), c.s('B1', 1), c.s('C1', 2)]),
          row(2, [c.n('A2', 1), c.n('B2', 100000), c.n('C2', 8000)]),
          row(3, [
            c.n('A3', 2),
            c.f('B3', 'B2-C2', 92000, ' t="shared" ref="B3:B5" si="0"'),
            c.n('C3', 8000),
          ]),
          row(4, [c.n('A4', 3), c.shared('B4', 0, 84000), c.n('C4', 8000)]),
          row(5, [c.n('A5', 4), c.shared('B5', 0, 76000), c.n('C5', 8000)]),
          row(6, [c.s('A6', 3), c.f('B6', 'ROUND(B2/AVERAGE(C2:C5),0)', 13)]),
        ].join(''),
      },
    ],
    ...extra,
  });
}

describe('importXlsx: content', () => {
  it('imports values, shared formulas and strings from an Excel-style file', () => {
    const result = importXlsx(runwayFixture(), { newId: ids() });
    expect(result.workbook.sheets.map((s) => s.name)).toEqual(['Runway']);
    expect(cellAt(result, 0, 'A1')).toEqual({ value: 'Month' });
    expect(cellAt(result, 0, 'B2')).toEqual({ value: 100000 });
    // Shared formulas come out as one formula per cell, pointing at the right rows.
    expect(formulaText(result, 0, 'B3')).toBe('=B2-C2');
    expect(formulaText(result, 0, 'B4')).toBe('=B3-C3');
    expect(formulaText(result, 0, 'B5')).toBe('=B4-C4');
    expect(valueAfterImport(result, 0, 'B5')).toBe(76000);
    expect(valueAfterImport(result, 0, 'B6')).toBe(13);
    expect(result.report).toMatchObject({ format: 'xlsx', sheetCount: 1, formulaCount: 4 });
    expect(result.report.issues).toEqual([]);
  });

  it('gives sheets room to grow, and enough rows and columns for every reference', () => {
    const file = buildXlsx({
      sheets: [
        { name: 'A', sheetData: row(1, [c.f('A1', 'SUM(B:B)+Data!AB150', 0)]) },
        { name: 'Data', sheetData: row(1, [c.n('A1', 1)]) },
      ],
    });
    const result = importXlsx(file, { newId: ids(), verifyCalculation: false });
    expect(result.workbook.sheets[0]!.rows.length).toBe(100);
    expect(result.workbook.sheets[0]!.cols.length).toBe(26);
    expect(result.workbook.sheets[1]!.rows.length).toBe(150);
    expect(result.workbook.sheets[1]!.cols.length).toBe(28);
    expect(formulaText(result, 0, 'A1')).toBe('=SUM(B:B)+Data!AB150');
  });

  it('keeps number formats and turns comments into notes', () => {
    const wb = XLSX.utils.book_new();
    const ws: XLSX.WorkSheet = {
      '!ref': 'A1:B1',
      A1: { t: 'n', v: 0.25, z: '0%' },
      B1: { t: 's', v: 'check', c: [{ a: 'Aman', t: 'Is this right?' }] as XLSX.Comments },
    };
    XLSX.utils.book_append_sheet(wb, ws, 'S');
    const bytes = new Uint8Array(
      XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer,
    );
    const result = importXlsx(bytes, { newId: ids() });
    expect(cellAt(result, 0, 'A1')).toEqual({ value: 0.25, format: '0%' });
    expect(cellAt(result, 0, 'B1')).toEqual({ value: 'check', note: 'Is this right?' });
  });

  it('imports named ranges and constants, and skips the ones it cannot use', () => {
    const file = buildXlsx({
      sheets: [
        {
          name: 'Inputs',
          sheetData: row(1, [c.n('A1', 1), c.n('A2', 2), c.f('B1', 'SUM(prices)*rate', 0.3)]),
        },
      ],
      definedNames: [
        { name: 'prices', ref: 'Inputs!$A$1:$A$2' },
        { name: 'rate', ref: '0.1' },
        { name: 'label', ref: '"Q1 ""final"""' },
        { name: '_xlnm.Print_Area', ref: 'Inputs!$A$1:$B$2', localSheetId: 0 },
        { name: 'broken', ref: '#REF!' },
        { name: 'formula', ref: 'SUM(Inputs!$A$1:$A$2)' },
      ],
    });
    const result = importXlsx(file, { newId: ids() });
    const names = result.workbook.namedRanges;
    expect(Object.keys(names).sort()).toEqual(['label', 'prices', 'rate']);
    expect(names.rate).toEqual({ kind: 'value', value: 0.1 });
    expect(names.label).toEqual({ kind: 'value', value: 'Q1 "final"' });
    expect(names.prices).toMatchObject({ kind: 'range', sheet: result.workbook.sheets[0]!.id });
    expect(valueAfterImport(result, 0, 'B1')).toBeCloseTo(0.3);
    expect(result.report.issueCounts['named-range-skipped']).toBe(2);
  });

  it('imports text that looks like a number as text, and stores error values', () => {
    const file = buildXlsx({
      sheets: [
        {
          name: 'S',
          sheetData: row(1, [
            c.str('A1', '00123'),
            c.str('A2', 'TRUE'),
            c.b('A3', true),
            c.e('A4', '#N/A'),
          ]),
        },
      ],
    });
    const result = importXlsx(file, { newId: ids() });
    expect(cellAt(result, 0, 'A1')).toEqual({ value: '00123' });
    expect(cellAt(result, 0, 'A2')).toEqual({ value: 'TRUE' });
    expect(cellAt(result, 0, 'A3')).toEqual({ value: true });
    expect(cellAt(result, 0, 'A4')).toEqual({ value: null, formula: { t: 'err', v: '#N/A' } });
    expect(result.report.issueCounts['error-value']).toBe(1);
  });
});

describe('importXlsx: what it reports instead of dropping silently', () => {
  it('keeps the saved value for formulas it cannot read, and says why', () => {
    const file = buildXlsx({
      sheets: [
        {
          name: 'S',
          sheetData: row(1, [
            c.f('A1', 'Table1[Amount]', 9),
            c.f('A2', '[1]Other!A1', 5),
            c.f('A3', 'A1 A2', 0),
            c.f('A4', 'FANCYNEWFUNC(1)', 1),
            c.f('A5', 'SUM(A1:A3*2)', 28, ' t="array" ref="A5"'),
          ]),
        },
      ],
    });
    const result = importXlsx(file, { newId: ids(), verifyCalculation: false });
    expect(cellAt(result, 0, 'A1')).toEqual({ value: 9 });
    expect(cellAt(result, 0, 'A2')).toEqual({ value: 5 });
    expect(cellAt(result, 0, 'A3')).toEqual({ value: 0 });
    expect(formulaText(result, 0, 'A4')).toBe('=FANCYNEWFUNC(1)');
    expect(formulaText(result, 0, 'A5')).toBe('=SUM(A1:A3*2)');
    expect(result.report.issueCounts).toEqual({
      'structured-reference': 1,
      'external-link': 1,
      'formula-not-supported': 1,
      'unsupported-function': 1,
      'array-formula': 1,
    });
    const external = result.report.issues.find((i) => i.kind === 'external-link')!;
    expect(external).toMatchObject({
      sheet: 'S',
      cell: 'A2',
      detail: '=[1]Other!A1',
      severity: 'warning',
    });
  });

  it('reports macros, charts, pivot tables, images, tables and data connections', () => {
    const file = runwayFixture({
      extraParts: {
        'xl/vbaProject.bin': new Uint8Array([1, 2, 3]),
        'xl/charts/chart1.xml': '<chart/>',
        'xl/pivotTables/pivotTable1.xml': '<pivot/>',
        'xl/media/image1.png': new Uint8Array([137, 80, 78, 71]),
        'xl/tables/table1.xml': '<table/>',
        'xl/connections.xml': '<connections/>',
      },
    });
    const result = importXlsx(file, { newId: ids() });
    expect(kinds(result)).toEqual([
      'charts-dropped',
      'data-connections-removed',
      'images-dropped',
      'macros-removed',
      'pivot-tables-dropped',
      'tables-converted',
    ]);
    // The data still comes through.
    expect(valueAfterImport(result, 0, 'B6')).toBe(13);
  });

  it('reports hidden rows, columns and sheets, merged cells, validation and conditional formatting', () => {
    const file = buildXlsx({
      sheets: [
        {
          name: 'Visible',
          sheetData: row(1, [c.n('A1', 1)]) + row(2, [c.n('A2', 2)], ' hidden="1"'),
          after:
            '<mergeCells count="1"><mergeCell ref="B1:C1"/></mergeCells>' +
            '<conditionalFormatting sqref="A1"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>' +
            '<dataValidations count="1"><dataValidation type="whole" sqref="A1"><formula1>0</formula1></dataValidation></dataValidations>',
        },
        { name: 'Secret', state: 'hidden', sheetData: row(1, [c.n('A1', 3)]) },
      ],
    });
    const result = importXlsx(file, { newId: ids() });
    expect(kinds(result)).toEqual([
      'conditional-formatting-dropped',
      'data-validation-dropped',
      'hidden-rows',
      'hidden-sheet',
      'merged-cells',
    ]);
    expect(result.workbook.sheets.map((s) => s.name)).toEqual(['Visible', 'Secret']);
  });

  it('reports formulas whose recalculated value differs from what Excel saved', () => {
    const file = buildXlsx({
      sheets: [
        {
          name: 'S',
          sheetData: row(1, [
            c.n('A1', 2),
            c.f('B1', 'A1*10', 999),
            c.f('C1', 'A1*10', 20),
            c.f('D1', 'NOW()', 1),
          ]),
        },
      ],
    });
    const result = importXlsx(file, { newId: ids() });
    expect(result.report.issueCounts['value-differs']).toBe(1);
    expect(result.report.issues[0]).toMatchObject({
      kind: 'value-differs',
      cell: 'B1',
      message: 'Excel saved 999; Verity calculates 20.',
    });
  });

  it('caps the number of listed issues but keeps the full count', () => {
    const cells = Array.from({ length: 250 }, (_, i) =>
      row(i + 1, [c.f(`A${i + 1}`, 'Table1[X]', i)]),
    ).join('');
    const result = importXlsx(buildXlsx({ sheets: [{ name: 'S', sheetData: cells }] }), {
      newId: ids(),
    });
    expect(result.report.issueCounts['structured-reference']).toBe(250);
    expect(result.report.issues.filter((i) => i.kind === 'structured-reference')).toHaveLength(200);
  });
});

describe('import limits and bad files', () => {
  const code = (fn: () => unknown) => {
    try {
      fn();
      return 'no error';
    } catch (error) {
      return error instanceof ImportError ? error.code : String(error);
    }
  };

  it('rejects files over the size limit before reading them', () => {
    expect(code(() => importXlsx(runwayFixture(), { limits: { maxFileBytes: 100 } }))).toBe(
      'FILE_TOO_LARGE',
    );
  });

  it('rejects archives that unpack to far more than their size (zip bombs)', () => {
    const zeros = new Uint8Array(20 * 1024 * 1024);
    const file = runwayFixture({ extraParts: { 'xl/padding.bin': zeros } });
    expect(file.length).toBeLessThan(1024 * 1024);
    expect(code(() => importXlsx(file, { limits: { maxUnpackedBytes: 10 * 1024 * 1024 } }))).toBe(
      'SUSPICIOUS_COMPRESSION',
    );
  });

  it('rejects workbooks with too many cells', () => {
    expect(code(() => importXlsx(runwayFixture(), { limits: { maxCells: 5 } }))).toBe(
      'TOO_MANY_CELLS',
    );
  });

  it('rejects files that are not workbooks, with a clear message', () => {
    expect(code(() => importXlsx(new TextEncoder().encode('not a zip at all')))).toBe(
      'CORRUPT_FILE',
    );
    expect(code(() => importFile('old.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])))).toBe(
      'UNSUPPORTED_FILE',
    );
    expect(code(() => importFile('fake.xlsx', new TextEncoder().encode('a,b')))).toBe(
      'CORRUPT_FILE',
    );
  });

  it('picks the format from the file', () => {
    expect(importFile('model.xlsx', runwayFixture(), { newId: ids() }).report.format).toBe('xlsx');
    const csv = importFile('Q3 plan.csv', new TextEncoder().encode('a,b\n1,2\n'), { newId: ids() });
    expect(csv.report.format).toBe('csv');
    expect(csv.workbook.sheets[0]!.name).toBe('Q3 plan');
  });
});

describe('exportXlsx', () => {
  function exportedSheet(bytes: Uint8Array, name: string) {
    const wb = XLSX.read(bytes, { type: 'array', cellFormula: true, cellNF: true });
    return { wb, ws: wb.Sheets[name]! };
  }

  it('writes formulas with their calculated values, formats and notes', () => {
    const m = new Model([
      {
        name: 'Plan',
        rows: 5,
        cols: 3,
        cells: { A1: 10, A2: 20, A3: '=SUM(A1:A2)', B1: 'label', C1: '=A1/0' },
      },
    ]);
    const { bytes, report } = exportXlsx(m.store, m.snapshot);
    const { ws } = exportedSheet(bytes, 'Plan');
    expect(ws.A3).toMatchObject({ f: 'SUM(A1:A2)', v: 30, t: 'n' });
    expect(ws.B1).toMatchObject({ t: 's', v: 'label' });
    expect(ws.C1).toMatchObject({ t: 'e', f: 'A1/0' });
    expect(ws['!ref']).toBe('A1:C5');
    expect(report).toEqual({ renamedSheets: [], skippedNames: [] });
  });

  it('renames sheets that Excel would reject, and fixes the formulas that use them', () => {
    expect(excelSheetNames(['a/b', 'History', 'x'.repeat(40), 'Dup', 'dup', '', "'q'"])).toEqual([
      'a_b',
      'History_',
      'x'.repeat(31),
      'Dup',
      'dup (2)',
      'Sheet',
      'q',
    ]);
    const m = new Model([
      { name: 'Q1/Q2', rows: 2, cols: 2, cells: { A1: 5 } },
      { name: 'Summary', rows: 2, cols: 2, cells: { A1: "='Q1/Q2'!A1*2" } },
    ]);
    const { bytes, report } = exportXlsx(m.store, m.snapshot);
    expect(report.renamedSheets).toEqual([{ from: 'Q1/Q2', to: 'Q1_Q2' }]);
    const { ws } = exportedSheet(bytes, 'Summary');
    expect(ws.A1).toMatchObject({ f: 'Q1_Q2!A1*2', v: 10 });
  });

  it('writes named ranges, and leaves out ones that point at deleted cells', () => {
    const m = new Model([{ name: 'S', rows: 3, cols: 2, cells: { A1: 1 } }]);
    const sheet = m.sheet('S');
    let snap = setNamedRange(m.store, m.snapshot, 'prices', {
      kind: 'range',
      sheet: sheet.id,
      from: { row: sheet.rows[0]!, col: sheet.cols[0]! },
      to: { row: sheet.rows[2]!, col: sheet.cols[0]! },
    });
    snap = setNamedRange(m.store, snap, 'rate', { kind: 'value', value: 0.2 });
    snap = setNamedRange(m.store, snap, 'gone', {
      kind: 'range',
      sheet: sheet.id,
      from: { row: 'MISSING', col: sheet.cols[0]! },
      to: { row: 'MISSING', col: sheet.cols[0]! },
    });
    const { bytes, report } = exportXlsx(m.store, snap);
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.Workbook?.Names?.map((n) => [n.Name, n.Ref]).sort()).toEqual([
      ['prices', 'S!$A$1:$A$3'],
      ['rate', '0.2'],
    ]);
    expect(report.skippedNames).toEqual(['gone']);
  });

  it('round-trips tricky text exactly', () => {
    const tricky = [
      '',
      ' padded ',
      'line\nbreak',
      '<&>"\'',
      'emoji 📈',
      '_x0041_',
      'a_x005f_b',
      '=not a formula',
      '00123',
      'TRUE',
    ];
    const workbook: WorkbookData = {
      sheets: [
        {
          id: 'SHEET0000000000000000000001',
          name: 'T',
          rows: tricky.map((_, i) => `ROW${String(i).padStart(23, '0')}`),
          cols: ['COL00000000000000000000001'],
          cells: {},
        },
      ],
      namedRanges: {},
      settings: {},
    };
    const sheet = workbook.sheets[0]!;
    tricky.forEach(
      (text, i) => (sheet.cells[cellKey(sheet.rows[i]!, sheet.cols[0]!)] = { value: text }),
    );
    const store = new MemoryObjectStore();
    const { bytes } = exportXlsx(store, writeWorkbook(store, workbook));
    const back = importXlsx(bytes, { newId: ids() });
    tricky.forEach((text, i) =>
      expect(cellAt(back, 0, `A${i + 1}`), JSON.stringify(text)).toEqual({ value: text }),
    );
  });
});
