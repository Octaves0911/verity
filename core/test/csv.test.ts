import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cellKey,
  createSequentialIdGenerator,
  detectDelimiter,
  exportCsv,
  importCsv,
  inferCsvValue,
  MemoryObjectStore,
  parseCsv,
  writeWorkbook,
  type ImportResult,
} from '../src/index';
import { Model } from './calc-helpers';

const valueAt = (result: ImportResult, r: number, c: number) => {
  const sheet = result.workbook.sheets[0]!;
  return sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[c]!)]?.value;
};

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, delimiters and line breaks inside quotes', () => {
    expect(parseCsv('a,"b,c","say ""hi""","multi\nline"\r\n1,2,3,4', ',')).toEqual([
      ['a', 'b,c', 'say "hi"', 'multi\nline'],
      ['1', '2', '3', '4'],
    ]);
  });

  it('keeps empty fields and ignores a final line break', () => {
    expect(parseCsv('a,,c\n,,\n', ',')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
    expect(parseCsv('', ',')).toEqual([]);
  });

  it('detects the delimiter from the first line, ignoring quoted text', () => {
    expect(detectDelimiter('a;b;c\n1,2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('"x;y;z",b\n')).toBe(',');
    expect(detectDelimiter('single')).toBe(',');
  });
});

describe('inferCsvValue', () => {
  it('is conservative about types', () => {
    expect(inferCsvValue('42')).toBe(42);
    expect(inferCsvValue('-3.5e2')).toBe(-350);
    expect(inferCsvValue('00123')).toBe('00123');
    expect(inferCsvValue('1,000')).toBe('1,000');
    expect(inferCsvValue('1/2/2020')).toBe('1/2/2020');
    expect(inferCsvValue('TRUE')).toBe(true);
    expect(inferCsvValue('false')).toBe(false);
    expect(inferCsvValue('=1+2')).toBe('=1+2');
    expect(inferCsvValue("'=1+2")).toBe('=1+2');
    expect(inferCsvValue("'plain")).toBe("'plain");
    expect(inferCsvValue('')).toBeNull();
  });
});

describe('importCsv', () => {
  it('imports a CSV file as one sheet with room to grow', () => {
    const result = importCsv('\uFEFFName,Amount\nRent,4000\nTools,=600*2\n', {
      sheetName: 'Costs',
      newId: createSequentialIdGenerator('C'),
    });
    const sheet = result.workbook.sheets[0]!;
    expect(sheet.name).toBe('Costs');
    expect(sheet.rows.length).toBe(100);
    expect(sheet.cols.length).toBe(26);
    expect(valueAt(result, 0, 0)).toBe('Name');
    expect(valueAt(result, 1, 1)).toBe(4000);
    expect(valueAt(result, 2, 1)).toBe('=600*2');
    expect(result.report).toMatchObject({ format: 'csv', cellCount: 6, formulaCount: 0 });
    expect(result.report.issueCounts).toEqual({ 'csv-formula-as-text': 1 });
  });

  it('enforces limits', () => {
    expect(() => importCsv('a\nb\nc', { limits: { maxRows: 2 } })).toThrow(/rows/);
    expect(() => importCsv('a,b,c', { limits: { maxCols: 2 } })).toThrow(/columns/);
    expect(() => importCsv('a,b,c', { limits: { maxCells: 2 } })).toThrow(/cells/);
  });
});

describe('exportCsv', () => {
  it('writes computed values, quoting where needed', () => {
    const m = new Model([
      {
        name: 'S',
        rows: 5,
        cols: 4,
        cells: {
          A1: 'Item',
          B1: 'Cost',
          A2: 'Desk, oak',
          B2: 250,
          A3: 'Lamp',
          B3: '=B2/5',
          C3: true,
          A4: '=1/0',
        },
      },
    ]);
    const { text, protectedCount } = exportCsv(m.store, m.snapshot);
    expect(text).toBe('Item,Cost,\r\n"Desk, oak",250,\r\nLamp,50,TRUE\r\n#DIV/0!,,\r\n');
    expect(protectedCount).toBe(0);
  });

  it('protects text that a spreadsheet app would run as a formula', () => {
    const m = new Model([{ name: 'S', rows: 2, cols: 2, cells: { A1: 'x', B1: '-' } }]);
    const { setCell } = { setCell: undefined };
    void setCell;
    const store = m.store;
    const sheet = m.sheet('S');
    const snap = writeWorkbook(store, {
      sheets: [
        {
          ...sheet,
          cells: {
            [cellKey(sheet.rows[0]!, sheet.cols[0]!)]: { value: '=HYPERLINK("http://evil")' },
            [cellKey(sheet.rows[0]!, sheet.cols[1]!)]: { value: '@SUM(1)' },
            [cellKey(sheet.rows[1]!, sheet.cols[0]!)]: { value: -5 },
          },
        },
      ],
      namedRanges: {},
      settings: {},
    });
    const safe = exportCsv(store, snap);
    expect(safe.text).toBe(`"'=HYPERLINK(""http://evil"")",'@SUM(1)\r\n-5,\r\n`);
    expect(safe.protectedCount).toBe(2);
    expect(exportCsv(store, snap, { protectFormulas: false }).text.startsWith('"=HYPERLINK')).toBe(
      true,
    );
  });

  it('regression: a value full of another delimiter does not fool detection on re-import', () => {
    const m = new Model([
      { name: 'S', rows: 2, cols: 3, cells: { A1: ' ', B1: 0, C1: '|||', A2: 'a;b;c' } },
    ]);
    const back = importCsv(exportCsv(m.store, m.snapshot).text, {
      newId: createSequentialIdGenerator('Z'),
    });
    expect([
      valueAt(back, 0, 0),
      valueAt(back, 0, 1),
      valueAt(back, 0, 2),
      valueAt(back, 1, 0),
    ]).toEqual([' ', 0, '|||', 'a;b;c']);
  });

  it('round-trips plain values through CSV', () => {
    const textArb = fc.string({ maxLength: 12 }).filter((s) => s !== '' && inferCsvValue(s) === s);
    const valueArb = fc.oneof(
      fc.integer({ min: -1e9, max: 1e9 }),
      fc
        .double({ noNaN: true, noDefaultInfinity: true, min: -1e12, max: 1e12 })
        .filter((n) => !Object.is(n, -0)),
      fc.boolean(),
      textArb,
    );
    fc.assert(
      fc.property(
        fc.array(fc.array(valueArb, { minLength: 3, maxLength: 3 }), {
          minLength: 1,
          maxLength: 6,
        }),
        (grid) => {
          const newId = createSequentialIdGenerator('V');
          const sheet = {
            id: newId(),
            name: 'S',
            rows: grid.map(() => newId()),
            cols: [newId(), newId(), newId()],
            cells: {} as Record<string, { value: string | number | boolean }>,
          };
          grid.forEach((row, r) =>
            row.forEach(
              (value, c) => (sheet.cells[cellKey(sheet.rows[r]!, sheet.cols[c]!)] = { value }),
            ),
          );
          const store = new MemoryObjectStore();
          const snap = writeWorkbook(store, { sheets: [sheet], namedRanges: {}, settings: {} });
          const back = importCsv(exportCsv(store, snap).text, { newId });
          grid.forEach((row, r) =>
            row.forEach((value, c) => expect(valueAt(back, r, c)).toEqual(value)),
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});
