import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine, SheetView } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

async function setup(): Promise<{ engine: AsyncEngine; sheetId: string }> {
  const t = openTab(freshDatabaseName());
  tabs.push(t);
  await t.engine.setAuthor({ name: 'Aman' });
  const { state } = await t.engine.createWorkbook({ name: 'Edit test', rows: 10, cols: 4 });
  return { engine: t.engine, sheetId: state.sheets[0]!.id };
}

const at = (view: SheetView, row: number, col: number) =>
  view.cells.find((c) => c.row === row && c.col === col);

describe('editing operations', () => {
  it('shows values with their number format', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [
      { row: 0, col: 0, input: '1234567.891' },
      { row: 1, col: 0, input: '12%' },
    ]);
    const view = await engine.getSheet(sheetId);
    expect(at(view, 0, 0)).toMatchObject({ display: '1234567.891', input: '1234567.891' });
    expect(at(view, 1, 0)).toMatchObject({ display: '12%', value: 0.12, format: '0%' });
  });

  it('only reads the requested window', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [
      { row: 0, col: 0, input: 'a' },
      { row: 5, col: 2, input: 'b' },
      { row: 9, col: 3, input: 'c' },
    ]);
    const view = await engine.getSheet(sheetId, { row0: 4, row1: 9, col0: 1, col1: 2 });
    expect(view.cells.map((c) => c.input)).toEqual(['b']);
    expect(view).toMatchObject({ rowCount: 10, colCount: 4 });
  });

  it('undoes and redoes edits, and a new edit clears redo', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '1' }]);
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '2' }]);
    const value = async () => at(await engine.getSheet(sheetId), 0, 0)?.value;

    let state = await engine.undo();
    expect(await value()).toBe(1);
    expect(state).toMatchObject({ canUndo: true, canRedo: true });
    state = await engine.undo();
    expect(await value()).toBeUndefined();
    expect(state).toMatchObject({ canUndo: false, dirty: false });
    await engine.redo();
    expect(await value()).toBe(1);
    state = (await engine.setCells(sheetId, [{ row: 1, col: 0, input: 'x' }])).state;
    expect(state.canRedo).toBe(false);
  });

  it('switching scenario starts a fresh undo history', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '1' }]);
    await engine.commit({ message: 'one' });
    await engine.createBranch('other');
    const state = await engine.switchBranch('other');
    expect(state.canUndo).toBe(false);
  });

  it('inserts and deletes rows and columns, and formulas follow', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [
      { row: 0, col: 0, input: '10' },
      { row: 1, col: 0, input: '20' },
      { row: 2, col: 0, input: '=SUM(A1:A2)' },
    ]);
    let state = await engine.insertRows(sheetId, 1, 2);
    expect(state.sheets[0]!.rowCount).toBe(12);
    let view = await engine.getSheet(sheetId);
    expect(at(view, 4, 0)).toMatchObject({ input: '=SUM(A1:A4)', value: 30 });

    await engine.setCells(sheetId, [{ row: 1, col: 0, input: '5' }]);
    expect(at(await engine.getSheet(sheetId), 4, 0)?.value).toBe(35);

    state = await engine.deleteRows(sheetId, 1, 2);
    expect(state.sheets[0]!.rowCount).toBe(10);
    view = await engine.getSheet(sheetId);
    expect(at(view, 2, 0)).toMatchObject({ input: '=SUM(A1:A2)', value: 30 });

    await engine.insertCols(sheetId, 0, 1);
    expect(at(await engine.getSheet(sheetId), 2, 1)?.input).toBe('=SUM(B1:B2)');
    await engine.deleteCols(sheetId, 0, 1);
    expect(at(await engine.getSheet(sheetId), 2, 0)?.input).toBe('=SUM(A1:A2)');
    await expect(engine.insertRows(sheetId, 0, 0)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('copies cells with formulas that move, repeats to fill, and cuts', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [
      { row: 0, col: 0, input: '1' },
      { row: 1, col: 0, input: '2' },
      { row: 2, col: 0, input: '3' },
      { row: 0, col: 1, input: '=A1*10' },
    ]);
    // Fill down: the top cell repeated over the two below it.
    await engine.copyCells(
      sheetId,
      { row0: 0, row1: 0, col0: 1, col1: 1 },
      { row0: 1, row1: 2, col0: 1, col1: 1 },
    );
    let view = await engine.getSheet(sheetId);
    expect([1, 2].map((r) => at(view, r, 1)?.input)).toEqual(['=A2*10', '=A3*10']);
    expect(at(view, 2, 1)?.value).toBe(30);

    // A paste that does not fit a whole number of times is done once.
    await engine.copyCells(
      sheetId,
      { row0: 0, row1: 1, col0: 0, col1: 1 },
      { row0: 5, row1: 7, col0: 2, col1: 3 },
    );
    view = await engine.getSheet(sheetId);
    expect(at(view, 5, 3)?.input).toBe('=C6*10');
    expect(at(view, 7, 2)).toBeUndefined();

    // Cut moves the cells and clears where they were.
    await engine.copyCells(
      sheetId,
      { row0: 0, row1: 0, col0: 0, col1: 0 },
      { row0: 9, row1: 9, col0: 0, col1: 0 },
      { cut: true },
    );
    view = await engine.getSheet(sheetId);
    expect(at(view, 9, 0)?.value).toBe(1);
    expect(at(view, 0, 0)).toBeUndefined();
  });

  it('applies and removes number formats on non-empty cells', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [
      { row: 0, col: 0, input: '0.25' },
      { row: 1, col: 0, input: '1234.5' },
    ]);
    await engine.formatCells(sheetId, { row0: 0, row1: 2, col0: 0, col1: 1 }, '0%');
    let view = await engine.getSheet(sheetId);
    expect(view.cells.map((c) => c.display)).toEqual(['25%', '123450%']);
    await engine.formatCells(sheetId, { row0: 1, row1: 1, col0: 0, col1: 0 }, '#,##0.00');
    await engine.formatCells(sheetId, { row0: 0, row1: 0, col0: 0, col1: 0 }, null);
    view = await engine.getSheet(sheetId);
    expect(view.cells.map((c) => c.display)).toEqual(['0.25', '1,234.50']);
  });

  it('clears an area', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [
      { row: 0, col: 0, input: '1' },
      { row: 1, col: 1, input: '2' },
      { row: 3, col: 3, input: 'keep' },
    ]);
    await engine.clearCells(sheetId, { row0: 0, row1: 2, col0: 0, col1: 2 });
    expect((await engine.getSheet(sheetId)).cells.map((c) => c.input)).toEqual(['keep']);
  });

  it('adds, renames and deletes sheets', async () => {
    const { engine, sheetId } = await setup();
    let state = await engine.addSheet();
    expect(state.sheets.map((s) => s.name)).toEqual(['Sheet1', 'Sheet 2']);
    state = await engine.addSheet('Sheet1');
    expect(state.sheets.map((s) => s.name)).toEqual(['Sheet1', 'Sheet 2', 'Sheet1 3']);
    const second = state.sheets[1]!.id;
    await expect(engine.renameSheet(second, 'sheet1')).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    state = await engine.renameSheet(second, 'Assumptions');
    expect(state.sheets[1]!.name).toBe('Assumptions');
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '=Assumptions!A1+1' }]);
    expect(at(await engine.getSheet(sheetId), 0, 0)?.value).toBe(1);
    state = await engine.deleteSheet(second);
    expect(state.sheets).toHaveLength(2);
    await engine.deleteSheet(state.sheets[1]!.id);
    await expect(engine.deleteSheet(sheetId)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('refuses edits while viewing an old version', async () => {
    const { engine, sheetId } = await setup();
    const first = (await engine.getState()).headCommit;
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '1' }]);
    await engine.commit({ message: 'one' });
    await engine.viewCommit(first);
    await expect(engine.insertRows(sheetId, 0, 1)).rejects.toMatchObject({ code: 'DETACHED_HEAD' });
  });
});
