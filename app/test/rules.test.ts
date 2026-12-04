import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine, NewRuleInput } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

const CASH: NewRuleInput = {
  name: 'Cash never negative',
  range: 'Plan!F2:F13',
  measure: 'each',
  op: '>=',
  value: 0,
};

async function sample(db = freshDatabaseName()) {
  const t = openTab(db);
  tabs.push(t);
  const bytes = new Uint8Array(
    readFileSync(join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx')),
  );
  const { state } = await t.engine.createWorkbook({
    name: 'Runway',
    source: { fileName: 'startup-runway.xlsx', bytes },
  });
  const inputs = state.sheets.find((s) => s.name === 'Inputs')!.id;
  return { engine: t.engine, inputs, db, id: state.workbookId };
}

const hire = (engine: AsyncEngine, inputs: string, n: string) =>
  engine.setCells(inputs, [{ row: 5, col: 1, input: n }]);

describe('guard rules', () => {
  it('are checked against the sheet, kept with the workbook, and can be removed', async () => {
    const { engine, inputs, db, id } = await sample();
    const [rule] = await engine.addRule(CASH);
    expect(rule).toMatchObject({
      name: 'Cash never negative',
      range: 'Plan!F2:F13',
      description: 'every number in Plan!F2:F13 is at least 0',
      status: 'pass',
      failingCount: 0,
    });
    await hire(engine, inputs, '7');
    const [broken] = await engine.listRules();
    expect(broken!.status).toBe('fail');
    expect(broken!.failing.map((f) => f.ref)).toEqual(['Plan!F11', 'Plan!F12', 'Plan!F13']);
    expect(broken!.failing[0]).toMatchObject({ row: 10, col: 5 });

    // Another tab sees the rule.
    const other = openTab(db);
    tabs.push(other);
    await other.engine.openWorkbook(id);
    expect((await other.engine.listRules()).map((r) => r.name)).toEqual(['Cash never negative']);

    expect(await engine.deleteRule(rule!.id)).toEqual([]);
  });

  it('a sum rule, and bad rules are refused', async () => {
    const { engine } = await sample();
    const [sum] = await engine.addRule({
      name: 'Headcount',
      range: 'Inputs!B6:B8',
      measure: 'sum',
      op: '=',
      value: 11006,
    });
    // B6 + B7 + B8 = 4 + 11,000 + 2.
    expect(sum).toMatchObject({ status: 'pass', total: '11,006' });
    await expect(engine.addRule({ ...CASH, range: 'Nope!A1' })).rejects.toThrow(/no sheet/);
    await expect(engine.addRule({ ...CASH, name: ' ' })).rejects.toThrow(/name/);
    await expect(engine.addRule({ ...CASH, value: Number.NaN })).rejects.toThrow(/number/);
  });

  it('warn when saving, merging or reviewing a change that breaks them', async () => {
    const { engine, inputs } = await sample();
    await engine.addRule(CASH);
    await engine.createBranch('More hiring');
    await hire(engine, inputs, '7');
    const summary = await engine.changeSummary();
    expect(summary.ruleWarnings).toEqual([
      'Guard rule “Cash never negative” fails: Plan!F11 is -2,746, Plan!F12 is -114,510, Plan!F13 is -224,341 (every number in Plan!F2:F13 is at least 0).',
    ]);
    await engine.commit({ message: 'Hire three' });
    await engine.switchBranch('main');

    const preview = await engine.previewMerge('More hiring');
    expect(preview.status).toBe('fast-forward');
    expect(
      preview.warnings.some((w) => w.startsWith('Guard rule “Cash never negative” fails')),
    ).toBe(true);

    const proposal = await engine.createProposal({
      title: 'Hire',
      description: '',
      source: 'More hiring',
      target: 'main',
    });
    expect(proposal.review.ruleWarnings).toHaveLength(1);
  });

  it('find the version that broke a rule', async () => {
    const { engine, inputs } = await sample();
    const [rule] = await engine.addRule(CASH);
    for (const n of ['5', '6', '7', '8']) {
      await hire(engine, inputs, n);
      await engine.commit({ message: `Engineers to ${n}` });
    }
    const origin = await engine.ruleOrigin(rule!.id);
    // With 6 engineers cash runs out in month 12 (runway 11 months), so that version broke it.
    expect(origin).toMatchObject({ status: 'found', message: 'Engineers to 6' });
  });
});
