import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { passesCheck } from '../src/engine/investigate';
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

/** Saves one version per value of Engineers (Inputs!B6). Returns the version hashes. */
async function hiringHistory(engine: AsyncEngine, inputs: string, values: string[]) {
  const versions: string[] = [];
  for (const v of values) {
    await engine.setCells(inputs, [{ row: 5, col: 1, input: v }]);
    versions.push((await engine.commit({ message: `Engineers to ${v}` })).commit);
  }
  return versions;
}

describe('cell history (blame)', () => {
  it('lists who changed a cell, from what to what, newest first; unsaved changes too', async () => {
    const { engine, inputs } = await sample();
    await engine.setAuthor({ name: 'Ada' });
    const [five] = await hiringHistory(engine, inputs, ['5']);
    await engine.setCells(inputs, [{ row: 7, col: 1, input: '3' }]);
    await engine.commit({ message: 'Other hires to 3' });
    await engine.setCells(inputs, [{ row: 5, col: 1, input: '=B8*2' }]);
    const formula = (await engine.commit({ message: 'Tie engineers to other hires' })).commit;
    await engine.setCells(inputs, [{ row: 5, col: 1, input: '9' }]);

    const view = await engine.cellHistory(inputs, 5, 1);
    expect(view).toMatchObject({
      sheetName: 'Inputs',
      address: 'B6',
      current: '9',
      unsaved: { before: '=B8*2', after: '9' },
      truncated: false,
    });
    expect(view.items.map((i) => [i.commit, i.before, i.after, i.kind])).toEqual([
      [formula, '5', '=B8*2', 'changed'],
      [five, '4', '5', 'changed'],
      [expect.any(String), '', '4', 'added'],
    ]);
    expect(view.items[0]!.author.name).toBe('Ada');
  });

  it('refuses a cell outside the sheet', async () => {
    const { engine, inputs } = await sample();
    await expect(engine.cellHistory(inputs, 9999, 1)).rejects.toThrow(/outside the sheet/);
  });
});

describe('bisect', () => {
  it('finds the version that pushed runway below 12 months', async () => {
    const { engine, inputs } = await sample();
    const first = (await engine.log()).at(-1)!.hash;
    const versions = await hiringHistory(engine, inputs, ['4.5', '5', '6', '7', '8', '9']);
    const result = await engine.bisect({ good: first, cell: 'Plan!F16', op: '>=', value: '12' });
    expect(result.status).toBe('found');
    if (result.status !== 'found' && result.status !== 'bad-passes') return;
    expect(result.check).toBe('Plan!F16 is at least 12');
    expect(result.searched).toBe(6);
    const firstBad = result.firstBad!;
    expect(Number(firstBad.value)).toBeLessThan(12);
    expect(Number(result.lastGood!.value)).toBeGreaterThanOrEqual(12);
    expect(versions).toContain(firstBad.commit);
    // Every version before it passes; it and every later one fails (runway falls with hiring).
    const index = versions.indexOf(firstBad.commit);
    expect(firstBad.message).toBe(`Engineers to ${['4.5', '5', '6', '7', '8', '9'][index]}`);
    expect(result.steps.length).toBeLessThanOrEqual(2 + Math.ceil(Math.log2(6)));
    expect(result).toMatchObject({ row: 15, col: 5 });
    expect(result.changes).toEqual([
      expect.objectContaining({
        ref: 'Inputs!B6',
        label: 'Engineers',
        row: 5,
        col: 1,
        after: ['4.5', '5', '6', '7', '8', '9'][index],
      }),
    ]);
  });

  it('explains when there is nothing to find or the input is wrong', async () => {
    const { engine, inputs } = await sample();
    const first = (await engine.log()).at(-1)!.hash;
    await hiringHistory(engine, inputs, ['5']);
    expect(
      (await engine.bisect({ good: first, cell: 'Plan!F16', op: '>=', value: '1' })).status,
    ).toBe('bad-passes');
    expect(
      (await engine.bisect({ good: first, cell: 'Plan!F16', op: '>=', value: '99' })).status,
    ).toBe('good-fails');
    expect(await engine.bisect({ good: first, cell: 'Nope!A1', op: '>=', value: '1' })).toEqual({
      status: 'invalid',
      error: 'There is no sheet called Nope',
    });
    expect(await engine.bisect({ good: first, cell: 'Plan!F16', op: '>=' })).toMatchObject({
      status: 'invalid',
    });
  });
});

describe('passesCheck', () => {
  it('compares numbers and text, and fails on errors and missing cells', () => {
    expect(passesCheck(12, '>=', '12')).toBe(true);
    expect(passesCheck(11.9, '>=', '12')).toBe(false);
    expect(passesCheck(5, '<', '1,000')).toBe(true);
    expect(passesCheck('ok', '=', 'ok')).toBe(true);
    expect(passesCheck('ok', '!=', 'ok')).toBe(false);
    expect(passesCheck('text', '>', '1')).toBe(false);
    expect(passesCheck({ error: '#DIV/0!' }, 'no-error', '')).toBe(false);
    expect(passesCheck(null, 'no-error', '')).toBe(true);
    expect(passesCheck(undefined, '>=', '0')).toBe(false);
  });
});
