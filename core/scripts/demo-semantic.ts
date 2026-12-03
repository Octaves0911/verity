/**
 * Shows the semantic diff on a small runway model.
 * Run with: npm run demo:semantic --workspace core
 */
import {
  cellKey,
  createFormulaContext,
  createSequentialIdGenerator,
  createSheetData,
  emptyWorkbook,
  formulaToJson,
  MemoryObjectStore,
  parseFormula,
  semanticDiff,
  setCell,
  writeWorkbook,
  type CalcValue,
} from '../src/index';

const store = new MemoryObjectStore();
const sheet = createSheetData('Runway', 8, 2, createSequentialIdGenerator('D'));
const ctx = createFormulaContext([sheet], sheet.id);
const at = (a1: string) => {
  const col = a1.charCodeAt(0) - 65;
  const row = Number(a1.slice(1)) - 1;
  return { rowId: sheet.rows[row]!, colId: sheet.cols[col]! };
};
const put = (a1: string, content: string | number) => {
  const { rowId, colId } = at(a1);
  if (typeof content === 'string' && content.startsWith('=')) {
    const parsed = parseFormula(content, ctx);
    if (!parsed.ok) throw new Error(parsed.error);
    sheet.cells[cellKey(rowId, colId)] = { value: null, formula: formulaToJson(parsed.ast) };
  } else {
    sheet.cells[cellKey(rowId, colId)] = { value: content };
  }
};

const labels: Record<string, string> = {
  A1: 'Cash',
  A2: 'Base burn',
  A3: 'Cost per hire',
  A4: 'Planned hires',
  A5: 'Monthly burn',
  A6: 'Runway (months)',
  A7: 'Cash after a year',
};
for (const [a1, text] of Object.entries(labels)) put(a1, text);
put('B1', 1_000_000);
put('B2', 55_000);
put('B3', 8_000);
put('B4', 2);
put('B5', '=B2+B3*B4');
put('B6', '=ROUND(B1/B5,0)');
put('B7', '=B1-B5*12');

const before = writeWorkbook(store, { ...emptyWorkbook(), sheets: [sheet] });
const hires = at('B4');
const after = setCell(store, before, sheet.id, hires.rowId, hires.colId, { value: 5 });

const nameOf = (rowId: string) => {
  const index = sheet.rows.indexOf(rowId);
  return labels[`A${index + 1}`] ?? `row ${index + 1}`;
};
const show = (v: CalcValue) => (typeof v === 'object' && v !== null ? v.error : String(v));

const result = semanticDiff(store, before, after);
console.log('Planned hires 2 -> 5. What moved:\n');
for (const c of result.changes) {
  const pct =
    c.percent === null ? '' : `  (${c.percent >= 0 ? '+' : ''}${(c.percent * 100).toFixed(1)}%)`;
  const tag = c.edited ? 'edited    ' : `downstream ${c.depth}`;
  console.log(
    `  ${tag}  ${nameOf(c.rowId).padEnd(18)} ${show(c.before)} -> ${show(c.after)}${pct}`,
  );
}
console.log(
  `\n${result.counts.changed} cells changed (${result.counts.edited} edited, ${result.counts.downstream} downstream).`,
);
