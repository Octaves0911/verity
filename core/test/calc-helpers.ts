import {
  cellKey,
  createFormulaContext,
  createSequentialIdGenerator,
  createSheetData,
  emptyWorkbook,
  formulaToJson,
  MemoryObjectStore,
  parseAddress,
  parseFormula,
  setCell,
  writeWorkbook,
  type CellAddr,
  type CellData,
  type Hash,
  type SheetData,
} from '../src/index';

export type Content = string | number | boolean | null;

export interface SheetSpec {
  name: string;
  rows: number;
  cols: number;
  /** A1 address -> content. Strings starting with "=" are formulas; other strings are text. */
  cells?: Record<string, Content>;
}

/** A small workbook builder for calculation tests. Addresses are written as A1 text. */
export class Model {
  readonly store = new MemoryObjectStore();
  readonly sheets: SheetData[];
  snapshot: Hash;

  constructor(specs: SheetSpec[]) {
    const newId = createSequentialIdGenerator('K');
    this.sheets = specs.map((s) => createSheetData(s.name, s.rows, s.cols, newId));
    // Cells are filled in before writing, so building a large model is one pass, not one edit per cell.
    specs.forEach((spec, i) => {
      const sheet = this.sheets[i]!;
      for (const [address, content] of Object.entries(spec.cells ?? {})) {
        const parsed = parseAddress(address);
        if (!parsed) throw new Error(`Bad address ${address}`);
        const data = this.cellData(sheet.name, content);
        if (data) sheet.cells[cellKey(sheet.rows[parsed.row]!, sheet.cols[parsed.col]!)] = data;
      }
    });
    this.snapshot = writeWorkbook(this.store, { ...emptyWorkbook(), sheets: this.sheets });
  }

  sheet(name: string): SheetData {
    const sheet = this.sheets.find((s) => s.name === name);
    if (!sheet) throw new Error(`No sheet ${name}`);
    return sheet;
  }

  addr(sheetName: string, address: string): CellAddr {
    const sheet = this.sheet(sheetName);
    const parsed = parseAddress(address);
    if (!parsed) throw new Error(`Bad address ${address}`);
    return { sheet: sheet.id, row: sheet.rows[parsed.row]!, col: sheet.cols[parsed.col]! };
  }

  /** Cell data for a content string, parsing formulas against the original layout. */
  cellData(sheetName: string, content: Content): CellData | null {
    if (content === null) return null;
    if (typeof content === 'string' && content.startsWith('=')) {
      const ctx = createFormulaContext(this.sheets, this.sheet(sheetName).id);
      const result = parseFormula(content, ctx);
      if (!result.ok) throw new Error(`Cannot parse ${content}: ${result.error}`);
      return { value: null, formula: formulaToJson(result.ast) };
    }
    return { value: content };
  }

  setIn(snapshot: Hash, sheetName: string, address: string, content: Content): Hash {
    const a = this.addr(sheetName, address);
    return setCell(this.store, snapshot, a.sheet, a.row, a.col, this.cellData(sheetName, content));
  }

  /** Edits the current snapshot and returns the new one, leaving `this.snapshot` unchanged. */
  with(sheetName: string, edits: Record<string, Content>, from: Hash = this.snapshot): Hash {
    let snap = from;
    for (const [address, content] of Object.entries(edits)) {
      snap = this.setIn(snap, sheetName, address, content);
    }
    return snap;
  }

  key(sheetName: string, address: string): string {
    const a = this.addr(sheetName, address);
    return cellKey(a.row, a.col);
  }
}
