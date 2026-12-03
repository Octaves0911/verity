/**
 * Writes the synthetic sample workbooks in /samples. All numbers are made up.
 * Run with: npm run samples --workspace core
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cellKey,
  createFormulaContext,
  createSequentialIdGenerator,
  createSheetData,
  exportXlsx,
  formulaToJson,
  MemoryObjectStore,
  parseFormula,
  writeWorkbook,
  type CellData,
  type SheetData,
} from '../src/index';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'samples');
mkdirSync(root, { recursive: true });

type Content =
  string | number | { formula: string; format?: string } | { value: number; format: string };

function fill(sheets: SheetData[], sheet: SheetData, cells: Record<string, Content>) {
  const ctx = createFormulaContext(sheets, sheet.id);
  for (const [address, content] of Object.entries(cells)) {
    const col = address.charCodeAt(0) - 65;
    const row = Number(address.slice(1)) - 1;
    let data: CellData;
    if (typeof content === 'object' && 'formula' in content) {
      const parsed = parseFormula(content.formula, ctx);
      if (!parsed.ok) throw new Error(`${address}: ${parsed.error}`);
      data = { value: null, formula: formulaToJson(parsed.ast) };
      if (content.format) data.format = content.format;
    } else if (typeof content === 'object') {
      data = { value: content.value, format: content.format };
    } else {
      data = { value: content };
    }
    sheet.cells[cellKey(sheet.rows[row]!, sheet.cols[col]!)] = data;
  }
}

/* Startup runway model: inputs on one sheet, a 12-month projection on another. */
const newId = createSequentialIdGenerator('S');
const inputs = createSheetData('Inputs', 30, 6, newId);
const plan = createSheetData('Plan', 30, 8, newId);
const sheets = [inputs, plan];
const money = '#,##0';

fill(sheets, inputs, {
  A1: 'Assumption',
  B1: 'Value',
  A2: 'Starting cash',
  B2: { value: 1_200_000, format: money },
  A3: 'Monthly revenue (month 1)',
  B3: { value: 18_000, format: money },
  A4: 'Revenue growth per month',
  B4: { value: 0.06, format: '0%' },
  A5: 'Base costs per month',
  B5: { value: 52_000, format: money },
  A6: 'Engineers',
  B6: 4,
  A7: 'Cost per engineer per month',
  B7: { value: 11_000, format: money },
  A8: 'Other hires',
  B8: 2,
  A9: 'Cost per other hire per month',
  B9: { value: 7_500, format: money },
});

fill(sheets, plan, {
  A1: 'Month',
  B1: 'Revenue',
  C1: 'Payroll',
  D1: 'Other costs',
  E1: 'Net burn',
  F1: 'Cash at end',
});
for (let m = 1; m <= 12; m++) {
  const r = m + 1;
  fill(sheets, plan, {
    [`A${r}`]: m,
    [`B${r}`]: {
      formula: m === 1 ? '=Inputs!B3' : `=B${r - 1}*(1+Inputs!$B$4)`,
      format: money,
    },
    [`C${r}`]: { formula: '=Inputs!$B$6*Inputs!$B$7+Inputs!$B$8*Inputs!$B$9', format: money },
    [`D${r}`]: { formula: '=Inputs!$B$5', format: money },
    [`E${r}`]: { formula: `=C${r}+D${r}-B${r}`, format: money },
    [`F${r}`]: { formula: m === 1 ? `=Inputs!B2-E${r}` : `=F${r - 1}-E${r}`, format: money },
  });
}
fill(sheets, plan, {
  A15: 'Average monthly burn',
  F15: { formula: '=AVERAGE(E2:E13)', format: money },
  A16: 'Runway (months)',
  F16: { formula: '=ROUND(Inputs!B2/F15,0)' },
});

const store = new MemoryObjectStore();
const snapshot = writeWorkbook(store, { sheets, namedRanges: {}, settings: {} });
const { bytes } = exportXlsx(store, snapshot);
const file = join(root, 'startup-runway.xlsx');
writeFileSync(file, bytes);
console.log(`Wrote ${file} (${bytes.length.toLocaleString('en-US')} bytes)`);
