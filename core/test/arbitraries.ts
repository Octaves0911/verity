import fc from 'fast-check';
import {
  cellKey,
  createSequentialIdGenerator,
  type CellData,
  type CellValue,
  type Json,
  type SheetData,
  type WorkbookData,
} from '../src/index';

export const cellValueArb: fc.Arbitrary<CellValue> = fc.oneof(
  fc.integer({ min: -1000, max: 1000 }),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.string({ maxLength: 12 }),
  fc.boolean(),
  fc.constant(null),
);

export const jsonArb: fc.Arbitrary<Json> = fc.jsonValue({ maxDepth: 2 }) as fc.Arbitrary<Json>;

export const cellDataArb: fc.Arbitrary<CellData> = fc
  .record(
    {
      value: cellValueArb,
      formula: jsonArb,
      format: fc.constantFrom('0.00', '#,##0', '0%', 'yyyy-mm-dd'),
      note: fc.string({ maxLength: 20 }),
    },
    { requiredKeys: ['value'] },
  )
  .map((cell) => cell as CellData);

/** Builds a sheet from a seed shape. IDs come from a deterministic generator. */
const sheetArb = (newId: () => string): fc.Arbitrary<SheetData> =>
  fc
    .record({
      name: fc.string({ minLength: 1, maxLength: 8 }),
      rowCount: fc.integer({ min: 0, max: 6 }),
      colCount: fc.integer({ min: 0, max: 6 }),
      picks: fc.array(fc.tuple(fc.nat(), fc.nat(), cellDataArb), { maxLength: 20 }),
    })
    .map(({ name, rowCount, colCount, picks }) => {
      const sheet: SheetData = {
        id: newId(),
        name,
        rows: Array.from({ length: rowCount }, () => newId()),
        cols: Array.from({ length: colCount }, () => newId()),
        cells: {},
      };
      if (rowCount > 0 && colCount > 0) {
        for (const [r, c, cell] of picks) {
          sheet.cells[cellKey(sheet.rows[r % rowCount]!, sheet.cols[c % colCount]!)] = cell;
        }
      }
      return sheet;
    });

/** Random workbook with 0 to 3 sheets. Each call to the arbitrary uses fresh deterministic IDs. */
export const workbookArb: fc.Arbitrary<WorkbookData> = fc
  .tuple(
    fc.nat({ max: 3 }),
    fc.dictionary(fc.string({ maxLength: 6 }), jsonArb, { maxKeys: 3 }),
    fc.dictionary(fc.string({ maxLength: 6 }), jsonArb, { maxKeys: 3 }),
  )
  .chain(([sheetCount, namedRanges, settings]) => {
    const newId = createSequentialIdGenerator('W');
    return fc
      .tuple(...Array.from({ length: sheetCount }, () => sheetArb(newId)))
      .map((sheets) => ({ sheets, namedRanges, settings }) as WorkbookData);
  });
