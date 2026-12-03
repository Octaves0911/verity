import fc from 'fast-check';
import {
  addSheet,
  createSheetData,
  deleteCols,
  deleteRows,
  deleteSheet,
  getSheet,
  getSnapshot,
  insertCols,
  insertRows,
  moveCols,
  moveRows,
  renameSheet,
  setCell,
  setNamedRange,
  type CellData,
  type Hash,
  type ObjectStore,
} from '../src/index';
import { cellDataArb } from './arbitraries';

export type OpKind =
  | 'setCell'
  | 'clearCell'
  | 'insR'
  | 'insC'
  | 'delR'
  | 'delC'
  | 'movR'
  | 'movC'
  | 'rename'
  | 'addSheet'
  | 'delSheet'
  | 'reorder'
  | 'namedRange';

export interface Op {
  kind: OpKind;
  sheet: number;
  a: number;
  b: number;
  n: number;
  cell: CellData;
}

export const STRUCTURE_KINDS: OpKind[] = ['insR', 'insC', 'delR', 'delC', 'movR', 'movC'];
export const INSERT_DELETE_KINDS: OpKind[] = ['insR', 'insC', 'delR', 'delC'];

export const opArb = (kinds: OpKind[]): fc.Arbitrary<Op> =>
  fc.record({
    kind: fc.constantFrom(...kinds),
    sheet: fc.nat(5),
    a: fc.nat(1000),
    b: fc.nat(1000),
    n: fc.nat(1000),
    cell: cellDataArb,
  });

/** Applies one random edit through the public edit functions. Ops that cannot apply are skipped. */
export function applyOp(store: ObjectStore, snap: Hash, op: Op, newId: () => string): Hash {
  const snapshot = getSnapshot(store, snap);
  const sheetIds = snapshot.sheetOrder;

  if (op.kind === 'addSheet') {
    return addSheet(
      store,
      snap,
      createSheetData(`Sheet ${op.n}`, 1 + (op.a % 4), 1 + (op.b % 4), newId),
    );
  }
  if (sheetIds.length === 0) return snap;
  const sheetId = sheetIds[op.sheet % sheetIds.length]!;

  if (op.kind === 'delSheet') return deleteSheet(store, snap, sheetId);
  if (op.kind === 'rename') return renameSheet(store, snap, sheetId, `Renamed ${op.n % 7}`);
  if (op.kind === 'namedRange') {
    return setNamedRange(store, snap, `name${op.a % 3}`, op.b % 4 === 0 ? null : (op.n as number));
  }
  if (op.kind === 'reorder') {
    const order = [...snapshot.sheetOrder];
    order.push(order.splice(op.a % order.length, 1)[0]!);
    return store.put({ ...snapshot, sheetOrder: order });
  }

  const sheet = getSheet(store, snap, sheetId);
  const isRow = op.kind.endsWith('R');
  const axis = isRow ? sheet.rows : sheet.cols;

  switch (op.kind) {
    case 'setCell':
    case 'clearCell': {
      if (sheet.rows.length === 0 || sheet.cols.length === 0) return snap;
      const row = sheet.rows[op.a % sheet.rows.length]!;
      const col = sheet.cols[op.b % sheet.cols.length]!;
      return setCell(store, snap, sheetId, row, col, op.kind === 'clearCell' ? null : op.cell);
    }
    case 'insR':
    case 'insC': {
      const ids = Array.from({ length: 1 + (op.n % 3) }, () => newId());
      const index = op.a % (axis.length + 1);
      return isRow
        ? insertRows(store, snap, sheetId, index, ids)
        : insertCols(store, snap, sheetId, index, ids);
    }
    case 'delR':
    case 'delC': {
      if (axis.length === 0) return snap;
      const id = axis[op.a % axis.length]!;
      return isRow
        ? deleteRows(store, snap, sheetId, [id])
        : deleteCols(store, snap, sheetId, [id]);
    }
    case 'movR':
    case 'movC': {
      if (axis.length === 0) return snap;
      const count = Math.min(1 + (op.n % 3), axis.length);
      const start = op.a % (axis.length - count + 1);
      const ids = axis.slice(start, start + count);
      const toIndex = op.b % (axis.length - ids.length + 1);
      return isRow
        ? moveRows(store, snap, sheetId, ids, toIndex)
        : moveCols(store, snap, sheetId, ids, toIndex);
    }
    default:
      return snap;
  }
}

export function applyOps(store: ObjectStore, snap: Hash, ops: Op[], newId: () => string): Hash {
  return ops.reduce((current, op) => applyOp(store, current, op, newId), snap);
}
