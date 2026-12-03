import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

/** main and "Lean" both change B6 (4 -> 6 on main, 4 -> 3 on Lean); Lean also changes B8. */
async function diverged(): Promise<{ engine: AsyncEngine; sheetId: string }> {
  const t = openTab(freshDatabaseName());
  tabs.push(t);
  await t.engine.setAuthor({ name: 'Aman' });
  const { state } = await t.engine.createWorkbook({ name: 'Plan', rows: 12, cols: 4 });
  const sheetId = state.sheets[0]!.id;
  await t.engine.renameSheet(sheetId, 'Inputs');
  await t.engine.setCells(sheetId, [
    { row: 5, col: 1, input: '4' },
    { row: 7, col: 1, input: '2' },
    { row: 0, col: 2, input: '=B6*10' },
  ]);
  await t.engine.commit({ message: 'Start' });
  await t.engine.createBranch('Lean');
  await t.engine.setCells(sheetId, [
    { row: 5, col: 1, input: '3' },
    { row: 7, col: 1, input: '1' },
  ]);
  await t.engine.commit({ message: 'Lean plan' });
  await t.engine.switchBranch('main');
  await t.engine.setCells(sheetId, [{ row: 5, col: 1, input: '6' }]);
  await t.engine.commit({ message: 'More engineers' });
  return { engine: t.engine, sheetId };
}

const valueAt = async (engine: AsyncEngine, sheetId: string, row: number, col: number) =>
  (await engine.getSheet(sheetId)).cells.find((c) => c.row === row && c.col === col)?.input;

describe('merge preview for the conflict editor', () => {
  it('describes a same-cell conflict with names, addresses and the three versions', async () => {
    const { engine } = await diverged();
    const preview = await engine.previewMerge('Lean');
    expect(preview).toMatchObject({
      status: 'conflicts',
      ours: 'main',
      theirs: 'Lean',
      incoming: 1,
      unresolved: 1,
    });
    expect(preview.conflicts).toEqual([
      expect.objectContaining({
        kind: 'cell',
        title: 'Both scenarios changed Inputs!B6',
        location: 'B6',
        base: { text: '4', missing: false },
        ours: { text: '6', missing: false },
        theirs: { text: '3', missing: false },
        custom: 'cell',
        resolved: false,
        options: [
          { choice: 'ours', label: "Keep main's" },
          { choice: 'theirs', label: "Take Lean's" },
          { choice: 'base', label: 'Use the original' },
        ],
      }),
    ]);
    // The cleanly merged part (B8) already shows in what the merge would change.
    const edited = preview.changes!.sheets[0]!.edited.map((c) => c.address);
    expect(edited).toContain('B8');
  });

  it('merges once every conflict has a decision, and the merge has two parents', async () => {
    const { engine, sheetId } = await diverged();
    const id = (await engine.previewMerge('Lean')).conflicts[0]!.id;
    await expect(engine.completeMerge('Lean', {})).rejects.toMatchObject({
      code: 'UNRESOLVED_CONFLICTS',
    });

    const ready = await engine.previewMerge('Lean', { [id]: { choice: 'theirs' } });
    expect(ready).toMatchObject({ status: 'ready', unresolved: 0 });
    expect(ready.conflicts[0]).toMatchObject({ resolved: true, chosen: { choice: 'theirs' } });
    // The impact of the decision is visible before merging: C1 = B6*10.
    const impacted = ready.changes!.sheets[0]!.impacted.find((c) => c.address === 'C1');
    expect(impacted).toMatchObject({ before: '60', after: '30' });

    const { outcome, state } = await engine.completeMerge('Lean', {
      choices: { [id]: { choice: 'theirs' } },
      message: 'Go lean',
    });
    expect(outcome.status).toBe('merged');
    expect(state.dirty).toBe(false);
    expect(await valueAt(engine, sheetId, 5, 1)).toBe('3');
    expect(await valueAt(engine, sheetId, 7, 1)).toBe('1');
    const [merge] = await engine.log();
    expect(merge).toMatchObject({ message: 'Go lean' });
    expect(merge!.parents).toHaveLength(2);
    expect((await engine.previewMerge('Lean')).status).toBe('up-to-date');
  });

  it('accepts a typed-in answer, including a formula, and explains a mistake in it', async () => {
    const { engine, sheetId } = await diverged();
    const id = (await engine.previewMerge('Lean')).conflicts[0]!.id;
    const bad = await engine.previewMerge('Lean', {
      [id]: { choice: 'custom-input', input: '=SUM(B1' },
    });
    expect(bad.conflicts[0]).toMatchObject({
      resolved: false,
      inputError: expect.stringContaining(')'),
    });
    expect(bad.unresolved).toBe(1);

    const good = { [id]: { choice: 'custom-input' as const, input: '=B8+3' } };
    expect((await engine.previewMerge('Lean', good)).unresolved).toBe(0);
    await engine.completeMerge('Lean', { choices: good });
    expect(await valueAt(engine, sheetId, 5, 1)).toBe('=B8+3');
  });

  it('describes a row one side deleted and the other edited', async () => {
    const { engine, sheetId } = await diverged();
    await engine.switchBranch('Lean');
    await engine.setCells(sheetId, [{ row: 9, col: 0, input: 'Only on Lean' }]);
    await engine.commit({ message: 'note' });
    await engine.switchBranch('main');
    await engine.deleteRows(sheetId, 9, 1);
    await engine.commit({ message: 'Tidy up' });
    const preview = await engine.previewMerge('Lean');
    const row = preview.conflicts.find((c) => c.kind === 'axis-edit-delete')!;
    expect(row).toMatchObject({
      title: 'main deleted row 10 of Inputs; Lean edited it',
      options: [
        { choice: 'keep', label: 'Keep the row with the edits' },
        { choice: 'delete', label: 'Delete the row' },
      ],
    });
  });

  it('says when the merge is a simple move forward, and how many versions come in', async () => {
    const { engine, sheetId } = await diverged();
    await engine.createBranch('Ahead');
    await engine.setCells(sheetId, [{ row: 1, col: 1, input: '9' }]);
    await engine.commit({ message: 'one' });
    await engine.setCells(sheetId, [{ row: 2, col: 1, input: '8' }]);
    await engine.commit({ message: 'two' });
    await engine.switchBranch('main');
    const preview = await engine.previewMerge('Ahead');
    expect(preview).toMatchObject({ status: 'fast-forward', incoming: 2, conflicts: [] });
    expect(preview.changes!.counts.edited).toBe(2);
    const { outcome } = await engine.completeMerge('Ahead', {});
    expect(outcome.status).toBe('fast-forward');
  });
});
