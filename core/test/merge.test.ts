import { describe, expect, it } from 'vitest';
import {
  addSheet,
  createSequentialIdGenerator,
  createSheetData,
  deleteCols,
  deleteRows,
  deleteSheet,
  evaluateSnapshot,
  formulaToJson,
  getCell,
  getSheet,
  getSnapshot,
  insertRows,
  mergeCellData,
  mergeSnapshots,
  MergeError,
  moveRows,
  parseFormula,
  createFormulaContext,
  renameSheet,
  setCell,
  setNamedRange,
  type CellData,
  type Conflict,
  type MergeResult,
} from '../src/index';
import { Model } from './calc-helpers';

/** A small sheet with numbers in column A and B. */
function model() {
  return new Model([
    {
      name: 'S',
      rows: 6,
      cols: 4,
      cells: { A1: 1, A2: 2, A3: 3, A4: 4, B1: 10, B2: 20, B3: 30, B4: 40 },
    },
  ]);
}

const valueOf = (m: Model, snapshot: string, address: string): unknown => {
  const a = m.addr('S', address);
  return getCell(m.store, snapshot, a.sheet, a.row, a.col)?.value;
};

const conflictIds = (result: MergeResult) => result.conflicts.map((c) => c.id);
const find = (result: MergeResult, kind: Conflict['kind']) =>
  result.conflicts.find((c) => c.kind === kind);

describe('mergeSnapshots: cells', () => {
  it('combines edits to different cells without conflicts', () => {
    const m = model();
    const ours = m.with('S', { A1: 100 });
    const theirs = m.with('S', { B2: 200 });
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(result.conflicts).toEqual([]);
    expect(valueOf(m, result.snapshot, 'A1')).toBe(100);
    expect(valueOf(m, result.snapshot, 'B2')).toBe(200);
    expect(valueOf(m, result.snapshot, 'A2')).toBe(2);
  });

  it('is not a conflict when both sides make the same change', () => {
    const m = model();
    const result = mergeSnapshots(
      m.store,
      m.snapshot,
      m.with('S', { A1: 7, C1: 'x' }),
      m.with('S', { A1: 7, D1: 'y' }),
    );
    expect(result.conflicts).toEqual([]);
    expect(valueOf(m, result.snapshot, 'A1')).toBe(7);
    expect(valueOf(m, result.snapshot, 'C1')).toBe('x');
    expect(valueOf(m, result.snapshot, 'D1')).toBe('y');
  });

  it('flags the same cell changed two ways, settles it as ours until resolved', () => {
    const m = model();
    const ours = m.with('S', { A1: 'mine' });
    const theirs = m.with('S', { A1: 'theirs' });
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    const conflict = find(result, 'cell');
    expect(conflict).toMatchObject({
      kind: 'cell',
      base: { value: 1 },
      ours: { value: 'mine' },
      theirs: { value: 'theirs' },
      resolved: false,
    });
    expect(result.unresolved).toBe(1);
    expect(valueOf(m, result.snapshot, 'A1')).toBe('mine');

    const id = conflict!.id;
    const pickTheirs = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [id]: { choice: 'theirs' },
    });
    expect(pickTheirs.unresolved).toBe(0);
    expect(valueOf(m, pickTheirs.snapshot, 'A1')).toBe('theirs');
    expect(pickTheirs.conflicts[0]).toMatchObject({
      resolved: true,
      resolution: { choice: 'theirs' },
    });

    const base = mergeSnapshots(m.store, m.snapshot, ours, theirs, { [id]: { choice: 'base' } });
    expect(valueOf(m, base.snapshot, 'A1')).toBe(1);

    const custom = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [id]: { choice: 'custom', cell: { value: 'both', format: '0.0' } },
    });
    expect(getCell(m.store, custom.snapshot, ...cellArgs(m, 'A1'))).toEqual({
      value: 'both',
      format: '0.0',
    });

    const cleared = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [id]: { choice: 'custom', cell: null },
    });
    expect(valueOf(m, cleared.snapshot, 'A1')).toBeUndefined();
  });

  it('flags an edit against a cleared cell', () => {
    const m = model();
    const result = mergeSnapshots(
      m.store,
      m.snapshot,
      m.with('S', { A1: 50 }),
      m.with('S', { A1: null }),
    );
    expect(find(result, 'cell')).toMatchObject({ ours: { value: 50 }, theirs: null });
  });

  it('merges format and note changes made on different fields of the same cell', () => {
    const m = model();
    const a = m.addr('S', 'A1');
    const ours = setCell(m.store, m.snapshot, a.sheet, a.row, a.col, { value: 1, format: '0.00' });
    const theirs = setCell(m.store, m.snapshot, a.sheet, a.row, a.col, { value: 99 });
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(result.conflicts).toEqual([]);
    expect(getCell(m.store, result.snapshot, a.sheet, a.row, a.col)).toEqual({
      value: 99,
      format: '0.00',
    });
  });

  it('flags a value typed over a formula that the other side edited', () => {
    const m = new Model([{ name: 'S', rows: 3, cols: 3, cells: { A1: 1, B1: '=A1+1' } }]);
    const ours = m.with('S', { B1: 50 });
    const theirs = m.with('S', { B1: '=A1+2' });
    expect(find(mergeSnapshots(m.store, m.snapshot, ours, theirs), 'cell')).toBeDefined();
  });

  it('mergeCellData handles each field independently', () => {
    const base: CellData = { value: 1, format: 'a', note: 'n' };
    expect(mergeCellData(base, { ...base, format: 'b' }, { ...base, note: 'm' })).toEqual({
      value: 1,
      format: 'b',
      note: 'm',
    });
    expect(typeof mergeCellData(base, { ...base, format: 'b' }, { ...base, format: 'c' })).toBe(
      'symbol',
    );
    expect(typeof mergeCellData(base, null, { ...base, format: 'c' })).toBe('symbol');
  });

  it('rejects resolutions that do not fit the conflict, and lists stale ones', () => {
    const m = model();
    const ours = m.with('S', { A1: 'mine' });
    const theirs = m.with('S', { A1: 'theirs' });
    const id = find(mergeSnapshots(m.store, m.snapshot, ours, theirs), 'cell')!.id;
    expect(() =>
      mergeSnapshots(m.store, m.snapshot, ours, theirs, { [id]: { choice: 'delete' } }),
    ).toThrow(MergeError);
    expect(() =>
      mergeSnapshots(m.store, m.snapshot, ours, theirs, { [id]: { choice: 'custom' } }),
    ).toThrow(/needs a cell/);
    const stale = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      'cell:gone': { choice: 'ours' },
    });
    expect(stale.staleResolutions).toEqual(['cell:gone']);
  });

  it('skips work when one side did not change, or both are identical', () => {
    const m = model();
    const edited = m.with('S', { A1: 5 });
    expect(mergeSnapshots(m.store, m.snapshot, edited, m.snapshot).snapshot).toBe(edited);
    expect(mergeSnapshots(m.store, m.snapshot, m.snapshot, edited).snapshot).toBe(edited);
    expect(mergeSnapshots(m.store, m.snapshot, edited, edited).snapshot).toBe(edited);
  });
});

function cellArgs(m: Model, address: string): [string, string, string] {
  const a = m.addr('S', address);
  return [a.sheet, a.row, a.col];
}

describe('mergeSnapshots: rows and columns', () => {
  it('keeps rows both sides inserted, in a deterministic order', () => {
    const m = model();
    const sheet = m.sheet('S');
    const ours = insertRows(m.store, m.snapshot, sheet.id, 2, ['OURS0000000000000000000001']);
    const theirs = insertRows(m.store, m.snapshot, sheet.id, 2, ['THEIRS00000000000000000001']);
    const forward = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    const backward = mergeSnapshots(m.store, m.snapshot, theirs, ours);
    expect(forward.conflicts).toEqual([]);
    const rows = getSheet(m.store, forward.snapshot, sheet.id).rows;
    expect(rows).toHaveLength(8);
    expect(rows.indexOf('OURS0000000000000000000001')).toBeGreaterThan(
      rows.indexOf(sheet.rows[1]!),
    );
    expect(backward.snapshot).toBe(forward.snapshot);
  });

  it('applies a delete on one side and edits elsewhere on the other', () => {
    const m = model();
    const sheet = m.sheet('S');
    const ours = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[3]!]);
    const theirs = m.with('S', { A1: 111 });
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(result.conflicts).toEqual([]);
    expect(getSheet(m.store, result.snapshot, sheet.id).rows).not.toContain(sheet.rows[3]);
    expect(valueOf(m, result.snapshot, 'A1')).toBe(111);
  });

  it('flags a row deleted by one side and edited by the other, and honors keep and delete', () => {
    const m = model();
    const sheet = m.sheet('S');
    const row = sheet.rows[1]!;
    const ours = deleteRows(m.store, m.snapshot, sheet.id, [row]);
    const theirs = m.with('S', { A2: 222 });

    const open = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    const conflict = find(open, 'axis-edit-delete');
    expect(conflict).toMatchObject({
      axis: 'row',
      axisId: row,
      deletedBy: 'ours',
      resolved: false,
    });
    // Unresolved is settled like ours: the row is gone.
    expect(getSheet(m.store, open.snapshot, sheet.id).rows).not.toContain(row);

    const keep = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [conflict!.id]: { choice: 'keep' },
    });
    expect(getSheet(m.store, keep.snapshot, sheet.id).rows).toContain(row);
    expect(valueOf(m, keep.snapshot, 'A2')).toBe(222);
    expect(valueOf(m, keep.snapshot, 'B2')).toBe(20);
    expect(keep.unresolved).toBe(0);

    const drop = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [conflict!.id]: { choice: 'delete' },
    });
    expect(getSheet(m.store, drop.snapshot, sheet.id).rows).not.toContain(row);

    // Seen from the other side, the unresolved state keeps the row, because "ours" edited it.
    const flipped = mergeSnapshots(m.store, m.snapshot, theirs, ours);
    expect(find(flipped, 'axis-edit-delete')).toMatchObject({ deletedBy: 'theirs' });
    expect(getSheet(m.store, flipped.snapshot, sheet.id).rows).toContain(row);
  });

  it('flags a column deleted by one side and edited by the other', () => {
    const m = model();
    const sheet = m.sheet('S');
    const ours = deleteCols(m.store, m.snapshot, sheet.id, [sheet.cols[1]!]);
    const theirs = m.with('S', { B3: 333 });
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(find(result, 'axis-edit-delete')).toMatchObject({ axis: 'col', deletedBy: 'ours' });
  });

  it('does not flag a row both sides deleted', () => {
    const m = model();
    const sheet = m.sheet('S');
    const ours = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[0]!]);
    const theirs = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[0]!, sheet.rows[1]!]);
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(result.conflicts).toEqual([]);
    expect(getSheet(m.store, result.snapshot, sheet.id).rows).toEqual(sheet.rows.slice(2));
  });

  it('flags both sides moving the same row to different places', () => {
    const m = model();
    const sheet = m.sheet('S');
    const row = sheet.rows[0]!;
    const ours = moveRows(m.store, m.snapshot, sheet.id, [row], 5);
    const theirs = moveRows(m.store, m.snapshot, sheet.id, [row], 2);
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    const conflict = find(result, 'axis-move');
    expect(conflict).toMatchObject({ axis: 'row', axisId: row });
    const rowsOf = (r: MergeResult) => getSheet(m.store, r.snapshot, sheet.id).rows;
    expect(rowsOf(result)).toEqual(getSheet(m.store, ours, sheet.id).rows);
    const theirsWins = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [conflict!.id]: { choice: 'theirs' },
    });
    expect(rowsOf(theirsWins)).toEqual(getSheet(m.store, theirs, sheet.id).rows);
  });

  it('keeps a move and an insert that do not overlap', () => {
    const m = model();
    const sheet = m.sheet('S');
    const ours = moveRows(m.store, m.snapshot, sheet.id, [sheet.rows[0]!], 5);
    const theirs = insertRows(m.store, m.snapshot, sheet.id, 3, ['NEWROW0000000000000000001']);
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(result.conflicts).toEqual([]);
    const rows = getSheet(m.store, result.snapshot, sheet.id).rows;
    expect(rows).toHaveLength(7);
    expect(rows).toContain('NEWROW0000000000000000001');
    expect(rows.indexOf(sheet.rows[0]!)).toBeGreaterThan(rows.indexOf(sheet.rows[5]!));
  });
});

describe('mergeSnapshots: sheets, names and settings', () => {
  it('adds a sheet created on one side', () => {
    const m = model();
    const extra = createSheetData('Extra', 2, 2, createSequentialIdGenerator('E'));
    const result = mergeSnapshots(
      m.store,
      m.snapshot,
      addSheet(m.store, m.snapshot, extra),
      m.with('S', { A1: 9 }),
    );
    expect(result.conflicts).toEqual([]);
    expect(getSnapshot(m.store, result.snapshot).sheetOrder).toEqual([m.sheet('S').id, extra.id]);
    expect(valueOf(m, result.snapshot, 'A1')).toBe(9);
  });

  it('flags a renamed sheet that both sides renamed differently', () => {
    const m = model();
    const id = m.sheet('S').id;
    const ours = renameSheet(m.store, m.snapshot, id, 'Mine');
    const theirs = renameSheet(m.store, m.snapshot, id, 'Theirs');
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(find(result, 'value')).toMatchObject({
      scope: 'sheet-name',
      ours: { value: 'Mine' },
      theirs: { value: 'Theirs' },
    });
    expect(getSheet(m.store, result.snapshot, id).name).toBe('Mine');
    const custom = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [result.conflicts[0]!.id]: { choice: 'custom', value: 'Merged' },
    });
    expect(getSheet(m.store, custom.snapshot, id).name).toBe('Merged');
    // Renaming on one side while editing cells on the other is fine.
    expect(mergeSnapshots(m.store, m.snapshot, ours, m.with('S', { A1: 3 })).conflicts).toEqual([]);
  });

  it('flags a sheet deleted on one side and edited on the other', () => {
    const m = model();
    const id = m.sheet('S').id;
    const extra = createSheetData('Extra', 1, 1, createSequentialIdGenerator('E'));
    const base = addSheet(m.store, m.snapshot, extra);
    const ours = deleteSheet(m.store, base, id);
    const theirs = setCell(m.store, base, id, m.sheet('S').rows[0]!, m.sheet('S').cols[0]!, {
      value: 77,
    });
    const result = mergeSnapshots(m.store, base, ours, theirs);
    expect(find(result, 'sheet-edit-delete')).toMatchObject({ sheetId: id, deletedBy: 'ours' });
    expect(getSnapshot(m.store, result.snapshot).sheetOrder).toEqual([extra.id]);
    const kept = mergeSnapshots(m.store, base, ours, theirs, {
      [result.conflicts[0]!.id]: { choice: 'keep' },
    });
    expect(getSnapshot(m.store, kept.snapshot).sheetOrder).toContain(id);
    expect(valueOf(m, kept.snapshot, 'A1')).toBe(77);
    // Deleting an untouched sheet is not a conflict.
    expect(mergeSnapshots(m.store, base, ours, base).conflicts).toEqual([]);
  });

  it('merges named ranges and settings key by key', () => {
    const m = model();
    const ours = setNamedRange(
      m.store,
      setNamedRange(m.store, m.snapshot, 'a', 1),
      'shared',
      'mine',
    );
    const theirs = setNamedRange(
      m.store,
      setNamedRange(m.store, m.snapshot, 'b', 2),
      'shared',
      'theirs',
    );
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(getSnapshot(m.store, result.snapshot).namedRanges).toEqual({
      a: 1,
      b: 2,
      shared: 'mine',
    });
    expect(find(result, 'value')).toMatchObject({ scope: 'named-range', key: 'shared' });
    const removed = mergeSnapshots(m.store, ours, setNamedRange(m.store, ours, 'a', null), ours);
    expect(getSnapshot(m.store, removed.snapshot).namedRanges).toEqual({ shared: 'mine' });
  });
});

describe('mergeSnapshots: formulas that point at deleted rows', () => {
  function formulaModel() {
    const m = new Model([
      { name: 'S', rows: 6, cols: 3, cells: { A1: 1, A2: 2, A3: 3, B1: '=A1+A2' } },
    ]);
    const sheet = m.sheet('S');
    const formulaAt = (text: string) => {
      const ctx = createFormulaContext(m.sheets, sheet.id);
      const parsed = parseFormula(text, ctx);
      if (!parsed.ok) throw new Error(parsed.error);
      return { value: null, formula: formulaToJson(parsed.ast) } as CellData;
    };
    return { m, sheet, formulaAt };
  }

  it('flags a formula edited on one side that points at a row the other side deleted', () => {
    const { m, sheet, formulaAt } = formulaModel();
    const ours = setCell(
      m.store,
      m.snapshot,
      sheet.id,
      sheet.rows[3]!,
      sheet.cols[1]!,
      formulaAt('=A3*2'),
    );
    const theirs = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[2]!]);
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    const conflict = find(result, 'dangling-reference');
    expect(conflict).toMatchObject({
      authoredBy: 'ours',
      resolved: false,
      targets: [{ row: sheet.rows[2] }],
    });

    const evaluation = evaluateSnapshot(m.store, result.snapshot);
    const b4 = m.addr('S', 'B4');
    expect(evaluation.getValue(b4.sheet, b4.row, b4.col)).toEqual({ error: '#REF!' });

    const keep = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [conflict!.id]: { choice: 'keep' },
    });
    expect(keep.unresolved).toBe(0);
    const fixed = mergeSnapshots(m.store, m.snapshot, ours, theirs, {
      [conflict!.id]: { choice: 'custom', cell: { value: 0 } },
    });
    expect(getCell(m.store, fixed.snapshot, sheet.id, sheet.rows[3]!, sheet.cols[1]!)).toEqual({
      value: 0,
    });
  });

  it('flags a whole-column formula edited on one side when the other side deleted that column', () => {
    const { m, sheet, formulaAt } = formulaModel();
    const ours = setCell(
      m.store,
      m.snapshot,
      sheet.id,
      sheet.rows[5]!,
      sheet.cols[2]!,
      formulaAt('=SUM(A:A)'),
    );
    const theirs = deleteCols(m.store, m.snapshot, sheet.id, [sheet.cols[0]!]);
    const conflict = find(mergeSnapshots(m.store, m.snapshot, ours, theirs), 'dangling-reference');
    expect(conflict).toMatchObject({
      authoredBy: 'ours',
      targets: [{ row: null, col: sheet.cols[0] }],
    });
  });

  it('does not flag a formula edited on the same side that deleted the row', () => {
    const { m, sheet, formulaAt } = formulaModel();
    const deleted = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[2]!]);
    const ours = setCell(m.store, deleted, sheet.id, sheet.rows[3]!, sheet.cols[1]!, { value: 5 });
    const theirs = m.with('S', { C1: 'x' });
    expect(mergeSnapshots(m.store, m.snapshot, ours, theirs).conflicts).toEqual([]);
    void formulaAt;
  });

  it('warns, without a conflict, when an untouched formula loses a row it used', () => {
    const { m, sheet } = formulaModel();
    const ours = m.with('S', { C1: 'note' });
    const theirs = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[1]!]);
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    expect(result.conflicts).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        kind: 'dangling-reference',
        rowId: sheet.rows[0],
        colId: sheet.cols[1],
      }),
    ]);
  });

  it('does not warn about formulas that were already broken on both sides', () => {
    const { m, sheet } = formulaModel();
    const broken = deleteRows(m.store, m.snapshot, sheet.id, [sheet.rows[1]!]);
    const result = mergeSnapshots(
      m.store,
      broken,
      setCell(m.store, broken, sheet.id, sheet.rows[4]!, sheet.cols[0]!, { value: 1 }),
      setCell(m.store, broken, sheet.id, sheet.rows[5]!, sheet.cols[0]!, { value: 2 }),
    );
    expect(result.warnings).toEqual([]);
  });
});

describe('conflict bookkeeping', () => {
  it('lists conflicts sorted by ID with stable, descriptive IDs', () => {
    const m = model();
    const ours = m.with('S', { A1: 'o1', B1: 'o2' });
    const theirs = m.with('S', { A1: 't1', B1: 't2' });
    const result = mergeSnapshots(m.store, m.snapshot, ours, theirs);
    const sheetId = m.sheet('S').id;
    expect(conflictIds(result)).toEqual([
      `cell:${sheetId}:${m.sheet('S').rows[0]}:${m.sheet('S').cols[0]}`,
      `cell:${sheetId}:${m.sheet('S').rows[0]}:${m.sheet('S').cols[1]}`,
    ]);
    expect(result.unresolved).toBe(2);
  });
});
