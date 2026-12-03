import { describe, expect, it } from 'vitest';
import {
  createSequentialIdGenerator,
  getSnapshot,
  importCsv,
  importXlsx,
  isValidName,
  MemoryObjectStore,
  setNamedRange,
  writeWorkbook,
} from '../src/index';
import { Model } from './calc-helpers';
import { buildXlsx, c, row } from './xlsx-fixtures';

/** Imported files are untrusted input. These tests pin down how hostile content is handled. */
describe('security', () => {
  it('regression: a named range called __proto__ is stored as data, never as a prototype', () => {
    const m = new Model([{ name: 'S', rows: 1, cols: 1 }]);
    const snap = setNamedRange(m.store, m.snapshot, '__proto__', { polluted: true });
    const names = getSnapshot(m.store, snap).namedRanges;
    expect(Object.keys(names)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(names)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(isValidName('__proto__')).toBe(false);
  });

  it('an imported file cannot pollute prototypes through names, sheets or cells', () => {
    const file = buildXlsx({
      sheets: [
        { name: '__proto__', sheetData: row(1, [c.n('A1', 1), c.str('B1', '__proto__')]) },
        { name: 'constructor', sheetData: row(1, [c.f('A1', "'__proto__'!A1*2", 2)]) },
      ],
      definedNames: [
        { name: '__proto__', ref: "'__proto__'!$A$1" },
        { name: 'constructor', ref: '1' },
        { name: 'toString', ref: '2' },
      ],
    });
    const result = importXlsx(file, { newId: createSequentialIdGenerator('X') });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(result.workbook.namedRanges)).toBe(Object.prototype);
    expect(Object.keys(result.workbook.namedRanges).sort()).toEqual(['constructor', 'toString']);
    expect(result.report.issueCounts['named-range-skipped']).toBe(1);
    expect(result.workbook.sheets.map((s) => s.name)).toEqual(['__proto__', 'constructor']);
    // The data still works.
    const store = new MemoryObjectStore();
    expect(() => writeWorkbook(store, result.workbook)).not.toThrow();
    expect(result.report.issueCounts['value-differs']).toBeUndefined();
  });

  it('never runs anything from a file: macros are dropped and formulas in CSV stay text', () => {
    const xlsx = importXlsx(
      buildXlsx({
        sheets: [
          { name: 'S', sheetData: row(1, [c.f('A1', 'WEBSERVICE("http://example.com")', 0)]) },
        ],
        extraParts: { 'xl/vbaProject.bin': new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]) },
      }),
      { newId: createSequentialIdGenerator('Y') },
    );
    expect(xlsx.report.issueCounts['macros-removed']).toBe(1);
    // WEBSERVICE is not a function the engine provides, so nothing is fetched.
    expect(xlsx.report.issueCounts['unsupported-function']).toBe(1);

    const csv = importCsv('=cmd|"/c calc"!A1,@SUM(1)\n', {
      newId: createSequentialIdGenerator('Z'),
    });
    const cells = Object.values(csv.workbook.sheets[0]!.cells);
    expect(cells.every((cell) => cell.formula === undefined)).toBe(true);
  });
});
