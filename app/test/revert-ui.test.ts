import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

async function setup(): Promise<{ engine: AsyncEngine; sheetId: string; first: string }> {
  const t = openTab(freshDatabaseName());
  tabs.push(t);
  await t.engine.setAuthor({ name: 'Aman' });
  const { state } = await t.engine.createWorkbook({ name: 'Plan', rows: 12, cols: 4 });
  const sheetId = state.sheets[0]!.id;
  await t.engine.renameSheet(sheetId, 'Costs');
  await t.engine.setCells(sheetId, [
    { row: 0, col: 1, input: '4000' },
    { row: 1, col: 1, input: '600' },
    { row: 2, col: 1, input: '=B1+B2' },
  ]);
  const { commit: first } = await t.engine.commit({ message: 'Start' });
  return { engine: t.engine, sheetId, first };
}
const input = async (engine: AsyncEngine, sheetId: string, row: number, col: number) =>
  (await engine.getSheet(sheetId)).cells.find((c) => c.row === row && c.col === col)?.input;

describe('undo a version', () => {
  it('previews and undoes an older version, keeping later work', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 0, col: 1, input: '40000' }]);
    const { commit: typo } = await engine.commit({ message: 'Update rent' });
    await engine.setCells(sheetId, [{ row: 1, col: 1, input: '750' }]);
    await engine.commit({ message: 'Tools price rise' });

    const preview = await engine.previewRevert(typo);
    expect(preview).toMatchObject({
      status: 'ready',
      target: { message: 'Update rent', author: 'Aman' },
      conflicts: [],
    });
    expect(preview.changes!.sheets[0]!.edited).toEqual([
      expect.objectContaining({ address: 'B1', before: '40000', after: '4000' }),
    ]);
    expect(preview.changes!.sheets[0]!.impacted).toEqual([
      expect.objectContaining({ address: 'B3', before: '40750', after: '4750' }),
    ]);

    const { outcome } = await engine.completeRevert(typo, {});
    expect(outcome.status).toBe('reverted');
    expect(await input(engine, sheetId, 0, 1)).toBe('4000');
    expect(await input(engine, sheetId, 1, 1)).toBe('750');
    expect((await engine.log())[0]).toMatchObject({ message: 'Revert "Update rent"' });
  });

  it('asks about cells changed again later, in undo terms', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 0, col: 1, input: '5000' }]);
    const { commit: raise } = await engine.commit({ message: 'Raise rent' });
    await engine.setCells(sheetId, [{ row: 0, col: 1, input: '5500' }]);
    await engine.commit({ message: 'Raise again' });

    const preview = await engine.previewRevert(raise);
    expect(preview.status).toBe('conflicts');
    const conflict = preview.conflicts[0]!;
    expect(conflict).toMatchObject({
      title: 'Costs!B1 was changed again after that version',
      base: { text: '5000' },
      ours: { text: '5500' },
      theirs: { text: '4000' },
      options: [
        { choice: 'ours', label: 'Keep it as it is now' },
        { choice: 'theirs', label: 'Undo it (back to before that version)' },
      ],
    });
    await expect(engine.completeRevert(raise, {})).rejects.toMatchObject({
      code: 'UNRESOLVED_CONFLICTS',
    });
    // Keeping the later value leaves nothing to undo.
    expect((await engine.previewRevert(raise, { [conflict.id]: { choice: 'ours' } })).status).toBe(
      'no-changes',
    );
    await engine.completeRevert(raise, {
      choices: { [conflict.id]: { choice: 'custom-input', input: '4200' } },
      message: 'Settle rent',
    });
    expect(await input(engine, sheetId, 0, 1)).toBe('4200');
    expect((await engine.log())[0]!.message).toBe('Settle rent');
  });

  it('says why a version cannot be undone', async () => {
    const { engine, sheetId, first } = await setup();
    const root = (await engine.log()).at(-1)!.hash;
    expect(await engine.previewRevert(root)).toMatchObject({
      status: 'not-allowed',
      reason: expect.stringContaining('first version'),
    });
    await engine.createBranch('Other');
    await engine.setCells(sheetId, [{ row: 5, col: 0, input: 'x' }]);
    const { commit: elsewhere } = await engine.commit({ message: 'Only on Other' });
    await engine.switchBranch('main');
    expect(await engine.previewRevert(elsewhere)).toMatchObject({
      status: 'not-allowed',
      reason: expect.stringContaining("main's history"),
    });
    await engine.setCells(sheetId, [{ row: 0, col: 1, input: '1' }]);
    await engine.commit({ message: 'one' });
    const { commit: one } = { commit: (await engine.getState()).headCommit };
    await engine.completeRevert(one, {});
    expect((await engine.previewRevert(one)).status).toBe('no-changes');
    void first;
  });
});

describe('recovering deleted work', () => {
  it('brings back a deleted scenario, under its name or a new one', async () => {
    const { engine, sheetId } = await setup();
    await engine.createBranch('Lean');
    await engine.setCells(sheetId, [{ row: 0, col: 1, input: '3000' }]);
    await engine.commit({ message: 'Cheaper office' });
    await engine.switchBranch('main');
    await engine.deleteBranch('Lean', { force: true });

    const found = await engine.recoverable();
    expect(found.scenarios).toEqual([
      expect.objectContaining({ name: 'Lean', lastMessage: 'Cheaper office', nameTaken: false }),
    ]);
    let state = await engine.restoreScenario('Lean');
    expect(state.branches.map((b) => b.name)).toEqual(['main', 'Lean']);
    expect((await engine.recoverable()).scenarios).toEqual([]);

    await engine.deleteBranch('Lean', { force: true });
    await engine.createBranch('Lean', { switchTo: false });
    expect((await engine.recoverable()).scenarios[0]).toMatchObject({ nameTaken: true });
    await expect(engine.restoreScenario('Lean')).rejects.toMatchObject({ code: 'BRANCH_EXISTS' });
    state = await engine.restoreScenario('Lean', 'Lean (restored)');
    await engine.switchBranch('Lean (restored)');
    expect(await input(engine, sheetId, 0, 1)).toBe('3000');
    void state;
  });

  it('brings discarded changes back on top of what is there now', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [
      { row: 4, col: 0, input: 'Insurance' },
      { row: 4, col: 1, input: '120' },
    ]);
    await engine.discardChanges();
    expect(await input(engine, sheetId, 4, 0)).toBeUndefined();
    await engine.setCells(sheetId, [{ row: 6, col: 0, input: 'since then' }]);

    const { discarded } = await engine.recoverable();
    expect(discarded).toEqual([expect.objectContaining({ summary: 'Edit 2 cells in Costs' })]);
    const state = await engine.recoverDiscarded(discarded[0]!.id);
    expect(state.dirty).toBe(true);
    expect(await input(engine, sheetId, 4, 0)).toBe('Insurance');
    expect(await input(engine, sheetId, 6, 0)).toBe('since then');
  });

  it('refuses to recover discarded changes that clash with newer edits', async () => {
    const { engine, sheetId } = await setup();
    await engine.setCells(sheetId, [{ row: 0, col: 1, input: '9999' }]);
    await engine.discardChanges();
    await engine.setCells(sheetId, [{ row: 0, col: 1, input: '4100' }]);
    const { discarded } = await engine.recoverable();
    await expect(engine.recoverDiscarded(discarded[0]!.id)).rejects.toMatchObject({
      code: 'UNRESOLVED_CONFLICTS',
    });
    expect(await input(engine, sheetId, 0, 1)).toBe('4100');
  });
});
