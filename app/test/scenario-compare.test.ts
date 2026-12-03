import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

async function threeScenarios(): Promise<{ engine: AsyncEngine; inputs: string; plan: string }> {
  const t = openTab(freshDatabaseName());
  tabs.push(t);
  const bytes = new Uint8Array(
    readFileSync(join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx')),
  );
  const { state } = await t.engine.createWorkbook({
    name: 'Runway',
    source: { fileName: 'startup-runway.xlsx', bytes },
  });
  const inputs = state.sheets.find((s) => s.name === 'Inputs')!.id;
  const plan = state.sheets.find((s) => s.name === 'Plan')!.id;
  for (const [name, engineers] of [
    ['Lean', '2'],
    ['Aggressive', '9'],
  ] as const) {
    await t.engine.createBranch(name);
    await t.engine.setCells(inputs, [{ row: 5, col: 1, input: engineers }]);
    await t.engine.commit({ message: `${name} hiring` });
    await t.engine.switchBranch('main');
  }
  return { engine: t.engine, inputs, plan };
}

describe('compare scenarios', () => {
  it('suggests the key results and shows them side by side, with readable labels', async () => {
    const { engine } = await threeScenarios();
    const result = await engine.compareScenarios(['main', 'Lean', 'Aggressive']);
    expect(result.suggested).toBe(true);
    expect(result.scenarios.map((s) => s.name)).toEqual(['main', 'Lean', 'Aggressive']);
    const runway = result.outputs.find((o) => o.address === 'F16')!;
    expect(runway).toMatchObject({ sheetName: 'Plan', label: 'Runway (months)' });
    expect(runway.values.map((v) => v.display)).toEqual(['14', '19', '9']);
    const cash = result.outputs.find((o) => o.address === 'F13')!;
    expect(cash.label).toBe('Cash at end (row 13)');
    expect(cash.values[0]).toMatchObject({ display: '171,659' });
  });

  it('compares chosen cells, and includes unsaved changes on screen', async () => {
    const { engine, inputs, plan } = await threeScenarios();
    await engine.setCells(inputs, [{ row: 5, col: 1, input: '5' }]);
    const result = await engine.compareScenarios(
      ['main', 'Lean'],
      [
        { sheetId: inputs, row: 5, col: 1 },
        { sheetId: plan, row: 14, col: 5 },
      ],
    );
    expect(result.suggested).toBe(false);
    expect(result.scenarios).toEqual([
      { name: 'main', unsaved: true },
      { name: 'Lean', unsaved: false },
    ]);
    expect(result.outputs.map((o) => [o.label, o.values.map((v) => v.number)])).toEqual([
      ['Engineers', [5, 2]],
      ['Average monthly burn', [expect.any(Number), expect.any(Number)]],
    ]);
  });

  it('asks for 2 to 4 scenarios that exist', async () => {
    const { engine } = await threeScenarios();
    await expect(engine.compareScenarios(['main'])).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(engine.compareScenarios(['main', 'Nope'])).rejects.toMatchObject({
      message: expect.stringContaining('Nope'),
    });
  });
});
