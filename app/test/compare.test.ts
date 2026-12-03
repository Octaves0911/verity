import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

async function sample(): Promise<{ engine: AsyncEngine; inputs: string; plan: string }> {
  const t = openTab(freshDatabaseName());
  tabs.push(t);
  const bytes = new Uint8Array(
    readFileSync(join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx')),
  );
  const { state } = await t.engine.createWorkbook({
    name: 'Runway',
    source: { fileName: 'startup-runway.xlsx', bytes },
  });
  return {
    engine: t.engine,
    inputs: state.sheets.find((s) => s.name === 'Inputs')!.id,
    plan: state.sheets.find((s) => s.name === 'Plan')!.id,
  };
}

describe('compare', () => {
  it('shows the edit, the numbers it moved, ranked, and nothing else', async () => {
    const { engine, inputs, plan } = await sample();
    await engine.createBranch('More hiring');
    await engine.setCells(inputs, [{ row: 5, col: 1, input: '7' }]);
    await engine.commit({ message: 'Hire three more engineers' });

    const view = await engine.compare(
      { kind: 'branch', name: 'main' },
      { kind: 'branch', name: 'More hiring' },
    );
    const inputsView = view.sheets.find((s) => s.sheetId === inputs)!;
    expect(inputsView.edited).toEqual([
      expect.objectContaining({
        kind: 'changed',
        address: 'B6',
        row: 5,
        col: 1,
        before: '4',
        after: '7',
        beforeInput: '4',
        afterInput: '7',
        delta: 3,
        formula: 'none',
      }),
    ]);
    const planView = view.sheets.find((s) => s.sheetId === plan)!;
    const runway = planView.impacted.find((c) => c.address === 'F16')!;
    expect(runway).toMatchObject({ kind: 'impacted', before: '14', after: '10', delta: -4 });
    expect(planView.edited).toEqual([]);
    // Biggest movement first.
    const deltas = planView.impacted.map((c) => Math.abs(c.delta ?? 0));
    expect([...deltas].sort((a, b) => b - a)).toEqual(deltas);
    expect(view.counts).toMatchObject({ edited: 1 });
    expect(view.counts.impacted).toBe(planView.impacted.length);
  });

  it('compares unsaved changes with the last saved version, and flags risks with addresses', async () => {
    const { engine, plan } = await sample();
    const saved = (await engine.getState()).headCommit;
    // Typing a number over the runway formula.
    await engine.setCells(plan, [{ row: 15, col: 5, input: '20' }]);
    const view = await engine.compare({ kind: 'commit', hash: saved }, { kind: 'working' });
    expect(view.risks).toEqual([
      expect.objectContaining({
        rule: 'formula-overwritten',
        severity: 'warning',
        sheetName: 'Plan',
        address: 'F16',
        row: 15,
        col: 5,
      }),
    ]);
    const edited = view.sheets[0]!.edited[0]!;
    expect(edited).toMatchObject({
      formula: 'removed',
      beforeInput: '=ROUND(Inputs!B2/F15,0)',
      afterInput: '20',
      before: '14',
      after: '20',
    });
  });

  it('reports inserted rows as structure changes and marks cells in deleted rows', async () => {
    const { engine, inputs } = await sample();
    const saved = (await engine.getState()).headCommit;
    await engine.insertRows(inputs, 0, 2);
    let view = await engine.compare({ kind: 'commit', hash: saved }, { kind: 'working' });
    expect(view.sheets.find((s) => s.sheetId === inputs)).toMatchObject({
      rowsInserted: 2,
      edited: [],
    });
    expect(view.counts.edited).toBe(0);
    await engine.discardChanges();

    await engine.setCells(inputs, [{ row: 29, col: 0, input: 'note' }]);
    await engine.commit({ message: 'note' });
    const withNote = (await engine.getState()).headCommit;
    await engine.deleteRows(inputs, 29, 1);
    view = await engine.compare({ kind: 'commit', hash: withNote }, { kind: 'working' });
    expect(view.sheets.find((s) => s.sheetId === inputs)).toMatchObject({
      rowsDeleted: 1,
      edited: [],
    });
  });

  it('is empty for identical versions', async () => {
    const { engine } = await sample();
    const view = await engine.compare({ kind: 'branch', name: 'main' }, { kind: 'working' });
    expect(view).toMatchObject({ sheets: [], risks: [], counts: { edited: 0, impacted: 0 } });
  });
});
