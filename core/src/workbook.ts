import type { Json } from './canonical';
import {
  buildBuckets,
  cellEntries,
  dropColCells,
  dropRowCells,
  getCellHash,
  updateBuckets,
  type CellHashEdit,
} from './cells';
import { loadSheet, putSheet, type Sheet } from './sheets';
import { getTyped, type ObjectStore } from './store';
import type {
  CellData,
  CellObject,
  ColId,
  Hash,
  RowId,
  SheetData,
  SheetId,
  SnapshotObject,
  WorkbookData,
} from './types';

/* -------------------------------------------------------------------------- */
/* Cell keys and normalization                                                */
/* -------------------------------------------------------------------------- */

/** IDs are base32, so ':' can never appear inside one. */
export function cellKey(rowId: RowId, colId: ColId): string {
  return `${rowId}:${colId}`;
}

export function parseCellKey(key: string): { rowId: RowId; colId: ColId } {
  const index = key.indexOf(':');
  if (index <= 0 || index === key.length - 1) throw new Error(`Invalid cell key: ${key}`);
  return { rowId: key.slice(0, index), colId: key.slice(index + 1) };
}

/** A cell with no value, formula, format or note is the same as no cell. */
export function isEmptyCell(cell: CellData): boolean {
  return (
    (cell.value === null || cell.value === undefined) &&
    cell.formula === undefined &&
    cell.format === undefined &&
    cell.note === undefined
  );
}

export function toCellObject(cell: CellData): CellObject {
  const object: CellObject = { type: 'cell', value: cell.value ?? null };
  if (cell.formula !== undefined) object.formula = cell.formula;
  if (cell.format !== undefined) object.format = cell.format;
  if (cell.note !== undefined) object.note = cell.note;
  return object;
}

export function toCellData(object: CellObject): CellData {
  const cell: CellData = { value: object.value };
  if (object.formula !== undefined) cell.formula = object.formula;
  if (object.format !== undefined) cell.format = object.format;
  if (object.note !== undefined) cell.note = object.note;
  return cell;
}

/* -------------------------------------------------------------------------- */
/* Writing and reading whole workbooks                                        */
/* -------------------------------------------------------------------------- */

function assertUnique(ids: string[], what: string, sheetName: string): Set<string> {
  const set = new Set(ids);
  if (set.size !== ids.length) throw new Error(`Duplicate ${what} ID in sheet "${sheetName}"`);
  return set;
}

export function writeSheetData(store: ObjectStore, sheet: SheetData): Hash {
  const rowSet = assertUnique(sheet.rows, 'row', sheet.name);
  const colSet = assertUnique(sheet.cols, 'column', sheet.name);
  const entries: Array<{ rowId: RowId; colId: ColId; hash: Hash }> = [];
  for (const [key, cell] of Object.entries(sheet.cells)) {
    if (isEmptyCell(cell)) continue;
    const { rowId, colId } = parseCellKey(key);
    if (!rowSet.has(rowId) || !colSet.has(colId)) {
      throw new Error(`Cell ${key} in sheet "${sheet.name}" refers to an unknown row or column`);
    }
    entries.push({ rowId, colId, hash: store.put(toCellObject(cell)) });
  }
  return putSheet(store, {
    id: sheet.id,
    name: sheet.name,
    rows: sheet.rows,
    cols: sheet.cols,
    buckets: buildBuckets(store, entries),
  });
}

/** Writes a materialized workbook to the store and returns the snapshot hash. */
export function writeWorkbook(store: ObjectStore, workbook: WorkbookData): Hash {
  const sheets: Record<SheetId, Hash> = {};
  const sheetOrder: SheetId[] = [];
  for (const sheet of workbook.sheets) {
    if (sheets[sheet.id] !== undefined) throw new Error(`Duplicate sheet ID: ${sheet.id}`);
    sheets[sheet.id] = writeSheetData(store, sheet);
    sheetOrder.push(sheet.id);
  }
  return store.put({
    type: 'snapshot',
    sheetOrder,
    sheets,
    namedRanges: { ...workbook.namedRanges },
    settings: { ...workbook.settings },
  });
}

export function readSheet(store: ObjectStore, sheetHash: Hash): SheetData {
  const sheet = loadSheet(store, sheetHash);
  const cells: Record<string, CellData> = {};
  for (const { rowId, colId, hash } of cellEntries(store, sheet.buckets)) {
    cells[cellKey(rowId, colId)] = toCellData(getTyped(store, hash, 'cell'));
  }
  return { id: sheet.id, name: sheet.name, rows: [...sheet.rows], cols: [...sheet.cols], cells };
}

/** Materializes a snapshot into plain data. Inverse of `writeWorkbook`. */
export function readWorkbook(store: ObjectStore, snapshotHash: Hash): WorkbookData {
  const snapshot = getTyped(store, snapshotHash, 'snapshot');
  return {
    sheets: snapshot.sheetOrder.map((id) => readSheet(store, snapshot.sheets[id]!)),
    namedRanges: { ...snapshot.namedRanges },
    settings: { ...snapshot.settings },
  };
}

/** Keys (`cellKey`) of every non-empty cell in a sheet, in no particular order. */
export function sheetCellKeys(store: ObjectStore, sheet: Sheet): string[] {
  return [...cellEntries(store, sheet.buckets)].map((e) => cellKey(e.rowId, e.colId));
}

/* -------------------------------------------------------------------------- */
/* Builders                                                                   */
/* -------------------------------------------------------------------------- */

export function emptyWorkbook(): WorkbookData {
  return { sheets: [], namedRanges: {}, settings: {} };
}

export function createSheetData(
  name: string,
  rowCount: number,
  colCount: number,
  newId: () => string,
  id: SheetId = newId(),
): SheetData {
  return {
    id,
    name,
    rows: Array.from({ length: rowCount }, () => newId()),
    cols: Array.from({ length: colCount }, () => newId()),
    cells: {},
  };
}

/* -------------------------------------------------------------------------- */
/* Reading cells                                                              */
/* -------------------------------------------------------------------------- */

export function getSnapshot(store: ObjectStore, snapshotHash: Hash): SnapshotObject {
  return getTyped(store, snapshotHash, 'snapshot');
}

export function getSheet(store: ObjectStore, snapshotHash: Hash, sheetId: SheetId): Sheet {
  const snapshot = getSnapshot(store, snapshotHash);
  const sheetHash = snapshot.sheets[sheetId];
  if (sheetHash === undefined) throw new Error(`Unknown sheet: ${sheetId}`);
  return loadSheet(store, sheetHash);
}

export function getCell(
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  rowId: RowId,
  colId: ColId,
): CellData | undefined {
  const sheet = getSheet(store, snapshotHash, sheetId);
  const hash = getCellHash(store, sheet.buckets, rowId, colId);
  return hash === undefined ? undefined : toCellData(getTyped(store, hash, 'cell'));
}

/* -------------------------------------------------------------------------- */
/* Editing. Every edit returns a new snapshot hash; unchanged objects are     */
/* shared by hash (structural sharing).                                       */
/* -------------------------------------------------------------------------- */

function updateSheet(
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  update: (sheet: Sheet) => Sheet,
): Hash {
  const snapshot = getSnapshot(store, snapshotHash);
  const sheetHash = snapshot.sheets[sheetId];
  if (sheetHash === undefined) throw new Error(`Unknown sheet: ${sheetId}`);
  const next = update(loadSheet(store, sheetHash));
  const nextHash = putSheet(store, next);
  return store.put({ ...snapshot, sheets: { ...snapshot.sheets, [sheetId]: nextHash } });
}

export interface CellEdit {
  rowId: RowId;
  colId: ColId;
  /** `null` clears the cell. */
  cell: CellData | null;
}

/** Applies several cell edits to one sheet in a single step. */
export function setCells(
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  edits: CellEdit[],
): Hash {
  return updateSheet(store, snapshotHash, sheetId, (sheet) => {
    const rowSet = new Set(sheet.rows);
    const colSet = new Set(sheet.cols);
    const hashEdits: CellHashEdit[] = [];
    for (const edit of edits) {
      if (!rowSet.has(edit.rowId)) throw new Error(`Unknown row: ${edit.rowId}`);
      if (!colSet.has(edit.colId)) throw new Error(`Unknown column: ${edit.colId}`);
      hashEdits.push({
        rowId: edit.rowId,
        colId: edit.colId,
        hash:
          edit.cell === null || isEmptyCell(edit.cell) ? null : store.put(toCellObject(edit.cell)),
      });
    }
    return { ...sheet, buckets: updateBuckets(store, sheet.buckets, hashEdits) };
  });
}

export function setCell(
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  rowId: RowId,
  colId: ColId,
  cell: CellData | null,
): Hash {
  return setCells(store, snapshotHash, sheetId, [{ rowId, colId, cell }]);
}

type Axis = 'rows' | 'cols';

function insertIds(
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  axis: Axis,
  index: number,
  ids: string[],
): Hash {
  return updateSheet(store, snapshotHash, sheetId, (sheet) => {
    const list = sheet[axis];
    if (!Number.isInteger(index) || index < 0 || index > list.length) {
      throw new Error(`Insert index out of range: ${index}`);
    }
    const existing = new Set(list);
    for (const id of ids) {
      if (existing.has(id)) throw new Error(`ID already present: ${id}`);
    }
    if (new Set(ids).size !== ids.length) throw new Error('Duplicate IDs in insert');
    const next = [...list.slice(0, index), ...ids, ...list.slice(index)];
    return { ...sheet, [axis]: next };
  });
}

function deleteIds(
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  axis: Axis,
  ids: string[],
): Hash {
  return updateSheet(store, snapshotHash, sheetId, (sheet) => {
    const remove = new Set(ids);
    const list = sheet[axis];
    const known = new Set(list);
    for (const id of remove) {
      if (!known.has(id)) throw new Error(`Unknown ${axis === 'rows' ? 'row' : 'column'}: ${id}`);
    }
    const buckets =
      axis === 'rows'
        ? dropRowCells(store, sheet.buckets, remove)
        : dropColCells(store, sheet.buckets, remove);
    return { ...sheet, [axis]: list.filter((id) => !remove.has(id)), buckets };
  });
}

function moveIds(
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  axis: Axis,
  ids: string[],
  toIndex: number,
): Hash {
  return updateSheet(store, snapshotHash, sheetId, (sheet) => {
    const moving = new Set(ids);
    if (moving.size !== ids.length) throw new Error('Duplicate IDs in move');
    const known = new Set(sheet[axis]);
    for (const id of ids) if (!known.has(id)) throw new Error(`Unknown ID: ${id}`);
    const remaining = sheet[axis].filter((id) => !moving.has(id));
    if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex > remaining.length) {
      throw new Error(`Move index out of range: ${toIndex}`);
    }
    const next = [...remaining.slice(0, toIndex), ...ids, ...remaining.slice(toIndex)];
    return { ...sheet, [axis]: next };
  });
}

export const insertRows = (
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  index: number,
  ids: RowId[],
) => insertIds(store, snapshotHash, sheetId, 'rows', index, ids);

export const insertCols = (
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  index: number,
  ids: ColId[],
) => insertIds(store, snapshotHash, sheetId, 'cols', index, ids);

export const deleteRows = (
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  ids: RowId[],
) => deleteIds(store, snapshotHash, sheetId, 'rows', ids);

export const deleteCols = (
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  ids: ColId[],
) => deleteIds(store, snapshotHash, sheetId, 'cols', ids);

/** Moves rows so they appear, in the given order, at `toIndex` of the list without them. */
export const moveRows = (
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  ids: RowId[],
  toIndex: number,
) => moveIds(store, snapshotHash, sheetId, 'rows', ids, toIndex);

export const moveCols = (
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  ids: ColId[],
  toIndex: number,
) => moveIds(store, snapshotHash, sheetId, 'cols', ids, toIndex);

/* Sheet-level edits */

export function addSheet(store: ObjectStore, snapshotHash: Hash, sheet: SheetData): Hash {
  const snapshot = getSnapshot(store, snapshotHash);
  if (snapshot.sheets[sheet.id] !== undefined) throw new Error(`Duplicate sheet ID: ${sheet.id}`);
  const sheetHash = writeSheetData(store, sheet);
  return store.put({
    ...snapshot,
    sheetOrder: [...snapshot.sheetOrder, sheet.id],
    sheets: { ...snapshot.sheets, [sheet.id]: sheetHash },
  });
}

export function deleteSheet(store: ObjectStore, snapshotHash: Hash, sheetId: SheetId): Hash {
  const snapshot = getSnapshot(store, snapshotHash);
  if (snapshot.sheets[sheetId] === undefined) throw new Error(`Unknown sheet: ${sheetId}`);
  const sheets = { ...snapshot.sheets };
  delete sheets[sheetId];
  return store.put({
    ...snapshot,
    sheetOrder: snapshot.sheetOrder.filter((id) => id !== sheetId),
    sheets,
  });
}

export function renameSheet(
  store: ObjectStore,
  snapshotHash: Hash,
  sheetId: SheetId,
  name: string,
): Hash {
  return updateSheet(store, snapshotHash, sheetId, (sheet) => ({ ...sheet, name }));
}

export function setNamedRange(
  store: ObjectStore,
  snapshotHash: Hash,
  name: string,
  definition: Json | null,
): Hash {
  const snapshot = getSnapshot(store, snapshotHash);
  const namedRanges = { ...snapshot.namedRanges };
  if (definition === null) delete namedRanges[name];
  // defineProperty, not assignment: a name such as "__proto__" must become an own key, not
  // replace the object's prototype.
  else
    Object.defineProperty(namedRanges, name, {
      value: definition,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return store.put({ ...snapshot, namedRanges });
}
