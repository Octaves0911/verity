import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

async function setup(rows = 10, cols = 4): Promise<{ engine: AsyncEngine; sheetId: string }> {
  const t = openTab(freshDatabaseName());
  tabs.push(t);
  await t.engine.setAuthor({ name: 'Aman' });
  const { state } = await t.engine.createWorkbook({ name: 'Plan', rows, cols });
  await t.engine.renameSheet(state.sheets[0]!.id, 'Inputs');
  await t.engine.commit({ message: 'Name the sheet' });
  return { engine: t.engine, sheetId: state.sheets[0]!.id };
}

describe('change summary (what "Save version" would save)', () => {
  it('is empty when nothing changed', async () => {
    const { engine } = await setup();
    expect(await engine.changeSummary()).toMatchObject({
      empty: true,
      sheets: [],
      suggestedMessage: 'No changes',
    });
  });

  it('names a single cell change with its old and new value', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 5, col: 1, input: '4' }]);
    await engine.commit({ message: 'four' });
    await engine.setCells(sheetId, [{ row: 5, col: 1, input: '7' }]);
    expect((await engine.changeSummary()).suggestedMessage).toBe('Change Inputs!B6 from 4 to 7');
    await engine.setCells(sheetId, [{ row: 5, col: 1, input: '' }]);
    expect((await engine.changeSummary()).suggestedMessage).toBe('Clear Inputs!B6');
    await engine.setCells(sheetId, [
      { row: 0, col: 0, input: '=SUM(B1:B9)' },
      { row: 5, col: 1, input: '4' },
    ]);
    expect((await engine.changeSummary()).suggestedMessage).toBe('Set Inputs!A1 to =SUM(B1:B9)');
  });

  it('counts edits and structure changes, per sheet', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [
      { row: 0, col: 0, input: '1' },
      { row: 1, col: 0, input: '2' },
    ]);
    await engine.insertRows(sheetId, 0, 2);
    const summary = await engine.changeSummary();
    expect(summary.suggestedMessage).toBe('Edit 2 cells, insert 2 rows in Inputs');
    expect(summary.sheets).toEqual([
      expect.objectContaining({
        name: 'Inputs',
        status: 'changed',
        cellsChanged: 2,
        rowsInserted: 2,
      }),
    ]);
  });

  it('describes added, removed and renamed sheets, and flags overwritten formulas', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '=1+1' }]);
    await engine.commit({ message: 'formula' });
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '2' }]);
    let summary = await engine.changeSummary();
    expect(summary.sheets[0]).toMatchObject({ formulasOverwritten: 1 });
    await engine.discardChanges();

    await engine.addSheet('Costs');
    await engine.renameSheet(sheetId, 'Assumptions');
    summary = await engine.changeSummary();
    expect(summary.suggestedMessage).toBe('Add sheet Costs; Rename sheet Inputs to Assumptions');
  });
});

describe('scenarios', () => {
  it('creates a scenario at the current version, switches to it and takes unsaved changes along', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '99' }]);
    const state = await engine.createBranch('More hiring');
    expect(state.head).toEqual({ kind: 'branch', name: 'More hiring' });
    expect(state.dirty).toBe(true);
    await engine.commit({ message: 'Hire more' });

    const main = await engine.switchBranch('main');
    expect(main.dirty).toBe(false);
    expect((await engine.getSheet(sheetId)).cells).toEqual([]);
    const branches = main.branches.map((b) => [b.name, b.ahead, b.behind, b.isCurrent]);
    expect(branches).toEqual([
      ['main', 0, 0, true],
      ['More hiring', 1, 0, false],
    ]);
  });

  it('can create a scenario without switching to it', async () => {
    const { engine } = await setup();
    const state = await engine.createBranch('Later', { switchTo: false });
    expect(state.head).toEqual({ kind: 'branch', name: 'main' });
    expect(state.branches.map((b) => b.name)).toEqual(['main', 'Later']);
  });

  it('refuses to switch to another version with unsaved changes, unless told to discard them', async () => {
    const { engine, sheetId } = await setup();
    await engine.createBranch('Other');
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: 'only here' }]);
    await engine.commit({ message: 'on other' });
    await engine.switchBranch('main');
    await engine.setCells(sheetId, [{ row: 1, col: 1, input: 'unsaved' }]);
    await expect(engine.switchBranch('Other')).rejects.toMatchObject({
      code: 'DIRTY_WORKING_TREE',
    });
    const after = await engine.switchBranch('Other', { discard: true });
    expect(after).toMatchObject({ dirty: false, head: { name: 'Other' } });
  });

  it('renames and deletes scenarios, and protects unmerged work', async () => {
    const { engine, sheetId } = await setup();
    await engine.createBranch('Draft');
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: '1' }]);
    await engine.commit({ message: 'draft work' });
    let state = await engine.renameBranch('Draft', 'Final');
    expect(state.head).toEqual({ kind: 'branch', name: 'Final' });
    await expect(engine.renameBranch('Final', 'bad:name')).rejects.toMatchObject({
      code: 'INVALID_BRANCH_NAME',
    });
    await expect(engine.deleteBranch('Final')).rejects.toMatchObject({
      code: 'CANNOT_DELETE_CURRENT',
    });
    await engine.switchBranch('main');
    await expect(engine.deleteBranch('Final')).rejects.toMatchObject({ code: 'UNMERGED_BRANCH' });
    state = await engine.deleteBranch('Final', { force: true });
    expect(state.branches.map((b) => b.name)).toEqual(['main']);
  });
});

describe('version details', () => {
  it('describes a version: what it changed, and which scenarios have it', async () => {
    const { engine, sheetId } = await setup();
    const first = (await engine.log()).at(-1)!;
    await engine.setCells(sheetId, [{ row: 5, col: 1, input: '4' }]);
    const { commit: four } = await engine.commit({ message: 'Set engineers', body: 'Q1 plan' });
    await engine.createBranch('Lean');
    await engine.setCells(sheetId, [{ row: 5, col: 1, input: '3' }]);
    const { commit: three } = await engine.commit({ message: 'Fewer engineers' });

    const detail = await engine.commitDetail(four);
    expect(detail).toMatchObject({
      item: { message: 'Set engineers', body: 'Q1 plan', author: { name: 'Aman' } },
      tipOf: ['main'],
      containedIn: ['Lean', 'main'],
      isMerge: false,
      isHead: false,
    });
    expect(detail.changes.suggestedMessage).toBe('Set Inputs!B6 to 4');
    expect(await engine.commitDetail(three)).toMatchObject({
      tipOf: ['Lean'],
      containedIn: ['Lean'],
      isHead: true,
    });

    const root = await engine.commitDetail(first.hash);
    expect(root.item.parents).toEqual([]);
    expect(root.changes.sheets).toEqual([expect.objectContaining({ status: 'added' })]);
  });

  it('opens an old version read-only and comes back', async () => {
    const { engine, sheetId } = await setup();
    const before = (await engine.getState()).headCommit;
    await engine.setCells(sheetId, [{ row: 0, col: 0, input: 'new' }]);
    await engine.commit({ message: 'new value' });
    const viewing = await engine.viewCommit(before);
    expect(viewing.head).toEqual({ kind: 'detached', commit: before });
    expect((await engine.getSheet(sheetId)).cells).toEqual([]);
    await expect(engine.setCells(sheetId, [{ row: 0, col: 0, input: 'x' }])).rejects.toMatchObject({
      code: 'DETACHED_HEAD',
    });
    expect((await engine.commitDetail(before)).isHead).toBe(true);
    const back = await engine.switchBranch('main');
    expect(back.head).toEqual({ kind: 'branch', name: 'main' });
    expect((await engine.getSheet(sheetId)).cells.map((c) => c.input)).toEqual(['new']);
  });
});
