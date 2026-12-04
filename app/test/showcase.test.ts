import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AsyncEngine } from '../src/engine/api';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

const SAMPLE = new Uint8Array(
  readFileSync(join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx')),
);

async function demo(name = 'Aman'): Promise<{ engine: AsyncEngine; db: string; id: string }> {
  const db = freshDatabaseName();
  const t = openTab(db);
  tabs.push(t);
  await t.engine.setAuthor({ name });
  const state = await t.engine.createShowcase({ fileName: 'startup-runway.xlsx', bytes: SAMPLE });
  return { engine: t.engine, db, id: state.workbookId };
}

describe('the full demo workbook', () => {
  it('opens on main with scenarios, a merge, an undone version and three authors', async () => {
    const { engine } = await demo();
    const state = await engine.getState();
    expect(state).toMatchObject({
      name: 'Startup runway (full demo)',
      demo: true,
      dirty: false,
      access: { role: 'admin', owner: 'Aman', admins: ['Aman', 'Priya', 'Sam'] },
    });
    expect(state.head).toEqual({ kind: 'branch', name: 'main' });
    expect(state.branches.map((b) => b.name).sort()).toEqual([
      'growth-plan',
      'hiring-push',
      'lean-q1',
      'main',
    ]);

    const log = await engine.log();
    expect(new Set(log.map((l) => l.author.name))).toEqual(new Set(['Aman', 'Priya', 'Sam']));
    // A merge version has two parents; the undo says what it undoes.
    const merge = log.find((l) => l.message === 'Merge lean-q1 into main')!;
    expect(merge.parents).toHaveLength(2);
    expect(log.find((l) => l.message === 'Revert "Other hires to 9"')).toBeDefined();
    // The story runs over two weeks, oldest first.
    const times = log.map((l) => l.timestamp);
    expect(Math.max(...times) - Math.min(...times)).toBeGreaterThan(10 * 86_400_000);

    // Scenario status: lean-q1 is in main, the others are waiting.
    const byName = Object.fromEntries(state.branches.map((b) => [b.name, b]));
    expect(byName['lean-q1']).toMatchObject({ ahead: 0 });
    expect(byName['hiring-push']!.ahead).toBe(2);
    expect(byName['growth-plan']!.ahead).toBe(1);
  });

  it('has a scenario that was deleted and can be brought back', async () => {
    const { engine } = await demo();
    const recoverable = await engine.recoverable();
    expect(recoverable.scenarios).toMatchObject([
      { name: 'office-sublease', lastMessage: 'Sublease half of the new office', nameTaken: false },
    ]);
    const restored = await engine.restoreScenario('office-sublease');
    expect(restored.branches.map((b) => b.name)).toContain('office-sublease');
  });

  it('has two failing rules and one that holds, and finds the version that broke them', async () => {
    const { engine } = await demo();
    const rules = await engine.listRules();
    expect(rules.map((r) => [r.name, r.status])).toEqual([
      ['Cash never negative', 'fail'],
      ['Runway at least 12 months', 'fail'],
      ['Revenue growth stays under 10%', 'pass'],
    ]);
    expect(rules[0]!.failing.map((f) => f.ref)).toContain('Plan!F13');
    for (const rule of rules.slice(0, 2)) {
      expect(await engine.ruleOrigin(rule.id)).toMatchObject({
        status: 'found',
        message: 'New office: base costs 63,000',
        author: 'Aman',
      });
    }

    // Bisect finds the same version from the first one.
    const first = (await engine.log()).at(-1)!.hash;
    const found = await engine.bisect({ good: first, cell: 'Plan!F16', op: '>=', value: '12' });
    expect(found).toMatchObject({
      status: 'found',
      firstBad: { message: 'New office: base costs 63,000' },
      changes: [{ ref: 'Inputs!B5', before: '49000', after: '63000' }],
    });
  });

  it('keeps who changed a cell, and when, across merges', async () => {
    const { engine } = await demo();
    const inputs = (await engine.getState()).sheets.find((s) => s.name === 'Inputs')!.id;
    const history = await engine.cellHistory(inputs, 4, 1);
    expect(history.address).toBe('B5');
    expect(history.items.map((i) => [i.message, i.author.name, i.before, i.after])).toEqual([
      ['New office: base costs 63,000', 'Aman', '49000', '63000'],
      // The merged-in change is credited to the version that made it, not to the merge.
      ['Trim base costs to 49,000', 'Priya', '53000', '49000'],
      ['Lease renewal: base costs up to 53,000', 'Priya', '52000', '53000'],
      ['Start tracking startup-runway.xlsx', 'Aman', '', '52000'],
    ]);
  });

  it('has one proposal merged, one with a conflict, one ready, and one from a clone', async () => {
    const { engine } = await demo();
    const list = await engine.listProposals();
    // Newest first.
    expect(list.map((p) => [p.number, p.status, p.source, p.author])).toEqual([
      [4, 'open', 'pr/4', 'Aman'],
      [3, 'open', 'growth-plan', 'Sam'],
      [2, 'open', 'hiring-push', 'Sam'],
      [1, 'merged', 'lean-q1', 'Priya'],
    ]);
    expect(list.find((p) => p.number === 4)!.origin).toMatchObject({
      workbookName: 'Startup runway (full demo) (my clone)',
      branch: 'main',
    });
    const conflict = await engine.getProposal(list.find((p) => p.number === 2)!.id);
    expect(conflict.review).toMatchObject({ status: 'conflicts', conflicts: 1, incoming: 2 });
    expect(conflict.commentList.map((c) => [c.author, c.resolved, c.anchor?.address])).toEqual([
      ['Aman', false, 'B7'],
      ['Sam', false, 'B7'],
      ['Priya', true, 'B6'],
    ]);
    const ready = await engine.getProposal(list.find((p) => p.number === 3)!.id);
    expect(ready.review).toMatchObject({ status: 'fast-forward', incoming: 1, conflicts: 0 });
    // Merging it fixes the rules the office version broke.
    expect(ready.review.ruleWarnings ?? []).toEqual([]);
    const merged = await engine.getProposal(list.find((p) => p.number === 1)!.id);
    expect(merged.status).toBe('merged');
    expect(merged.mergedCommit).toBeTruthy();
  });

  it('the waiting merge shows its conflict, and the ready one fixes both rules', async () => {
    const { engine } = await demo();
    const hiring = await engine.previewMerge('hiring-push');
    expect(hiring.status).toBe('conflicts');
    expect(hiring.conflicts).toHaveLength(1);
    const growth = await engine.previewMerge('growth-plan');
    expect(growth.status).toBe('fast-forward');
    await engine.completeMerge('growth-plan', {});
    expect((await engine.listRules()).map((r) => r.status)).toEqual(['pass', 'pass', 'pass']);
  });

  it('adds a clone that is four versions behind, with a pull request open', async () => {
    const { engine, id } = await demo();
    const workbooks = await engine.listWorkbooks();
    expect(workbooks.map((w) => w.name).sort()).toEqual([
      'Startup runway (full demo)',
      'Startup runway (full demo) (my clone)',
    ]);
    const clone = workbooks.find((w) => w.upstreamName)!;
    expect(clone).toMatchObject({ upstreamName: 'Startup runway (full demo)', role: 'admin' });

    await engine.openWorkbook(clone.id);
    expect(await engine.upstreamStatus()).toMatchObject({
      exists: true,
      behind: 4,
      ahead: 1,
      pullRequests: [{ number: 4, status: 'open', branch: 'main' }],
    });
    // Pulling brings the four versions in without conflicts.
    expect(await engine.fetchUpstream()).toEqual({ branch: 'upstream/main', incoming: 4 });
    const preview = await engine.previewMerge('upstream/main');
    expect(preview.status).toBe('ready');
    await engine.completeMerge('upstream/main', {});
    expect(await engine.upstreamStatus()).toMatchObject({ behind: 0 });
    expect(id).not.toBe(clone.id);
  });

  it('other people can look but not change it, and need no name to try it out', async () => {
    const { db, id } = await demo();
    const other = openTab(db);
    tabs.push(other);
    await other.engine.setAuthor({ name: 'Visitor' });
    await other.engine.openWorkbook(id);
    expect((await other.engine.getState()).access.role).toBe('member');
    await expect(other.engine.createBranch('x')).rejects.toThrow(/Only an admin/);

    const anon = openTab(freshDatabaseName());
    tabs.push(anon);
    const state = await anon.engine.createShowcase({
      fileName: 'startup-runway.xlsx',
      bytes: SAMPLE,
    });
    expect(state.access).toMatchObject({ controlled: false, role: 'admin' });
  });
});
