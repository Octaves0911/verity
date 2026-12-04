import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkRule,
  checkRules,
  commit,
  compareOp,
  getCommit,
  getWorkingSnapshot,
  headCommitHash,
  insertRows,
  ruleOrigin,
  setCell,
  updateWorking,
  type GuardRule,
  type RuleOp,
  type Hash,
} from '../src/index';
import { alice, trackedWorkbook, type Fixture } from './repo-fixture';

function edit(f: Fixture, row: number, col: number, value: number | string | null) {
  updateWorking(f.repo, (store, snap) =>
    setCell(store, snap, f.sheet.id, f.rows[row]!, f.cols[col]!, value === null ? null : { value }),
  );
}
const save = (f: Fixture, message: string): Hash => commit(f.repo, { message, author: alice });

/** Column A, rows 1 to 5, at least 0. (The fixture has 100 and 200 in A1:A2.) */
function atLeastZero(f: Fixture, measure: GuardRule['measure'] = 'each'): GuardRule {
  return {
    id: 'r1',
    name: 'Never negative',
    sheetId: f.sheet.id,
    from: { rowId: f.rows[0]!, colId: f.cols[0]! },
    to: { rowId: f.rows[4]!, colId: f.cols[0]! },
    measure,
    op: '>=',
    value: 0,
  };
}

describe('guard rules', () => {
  it('checks every number in a range, skipping blanks and text, and lists what fails', () => {
    const f = trackedWorkbook();
    const rule = atLeastZero(f);
    const ok = checkRule(f.repo.store, getWorkingSnapshot(f.repo), rule);
    expect(ok).toEqual({ ruleId: 'r1', status: 'pass', failing: [], checked: 2 });
    edit(f, 2, 0, -5);
    edit(f, 3, 0, 'n/a');
    const bad = checkRule(f.repo.store, getWorkingSnapshot(f.repo), rule);
    expect(bad.status).toBe('fail');
    expect(bad.failing).toEqual([{ rowId: f.rows[2], colId: f.cols[0], value: -5 }]);
    expect(bad.checked).toBe(3);
  });

  it('checks a sum', () => {
    const f = trackedWorkbook();
    const rule: GuardRule = { ...atLeastZero(f, 'sum'), op: '=', value: 300 };
    expect(checkRules(f.repo.store, getWorkingSnapshot(f.repo), [rule])[0]).toMatchObject({
      status: 'pass',
      total: 300,
    });
    edit(f, 4, 0, 1);
    expect(checkRule(f.repo.store, getWorkingSnapshot(f.repo), rule)).toMatchObject({
      status: 'fail',
      total: 301,
    });
  });

  it('follows its range through row insertions, and covers rows inserted inside it', () => {
    const f = trackedWorkbook();
    const rule = atLeastZero(f);
    updateWorking(f.repo, (store, snap) => insertRows(store, snap, f.sheet.id, 0, ['TOP']));
    updateWorking(f.repo, (store, snap) => insertRows(store, snap, f.sheet.id, 2, ['MID']));
    updateWorking(f.repo, (store, snap) =>
      setCell(store, snap, f.sheet.id, 'MID', f.cols[0]!, { value: -1 }),
    );
    updateWorking(f.repo, (store, snap) =>
      setCell(store, snap, f.sheet.id, 'TOP', f.cols[0]!, { value: -1 }),
    );
    const result = checkRule(f.repo.store, getWorkingSnapshot(f.repo), rule);
    // TOP is above the range; MID is inside it.
    expect(result.failing.map((c) => c.rowId)).toEqual(['MID']);
  });

  it('reports a range whose corner was deleted as missing', () => {
    const f = trackedWorkbook();
    const rule = { ...atLeastZero(f), to: { rowId: 'gone', colId: f.cols[0]! } };
    expect(checkRule(f.repo.store, getWorkingSnapshot(f.repo), rule).status).toBe('missing');
  });

  it('finds the version that broke a rule', () => {
    const f = trackedWorkbook();
    edit(f, 2, 0, 3);
    save(f, 'Fine');
    edit(f, 3, 0, -7);
    const broke = save(f, 'Oops');
    edit(f, 4, 0, 9);
    save(f, 'Later');
    const rule = atLeastZero(f);
    expect(ruleOrigin(f.repo.store, headCommitHash(f.repo), rule)).toMatchObject({
      status: 'found',
      commit: broke,
    });
    edit(f, 3, 0, 0);
    const fixed = save(f, 'Fix');
    expect(ruleOrigin(f.repo.store, fixed, rule)).toEqual({ status: 'passing' });
    const always = { ...rule, op: '>' as const, value: 1000 };
    expect(ruleOrigin(f.repo.store, fixed, always)).toMatchObject({ status: 'since-start' });
    expect(getCommit(f.repo.store, f.firstCommit).parents).toEqual([]);
  });

  it('property: "each" passes exactly when every number in the range passes', () => {
    fc.assert(
      fc.property(
        fc.array(fc.option(fc.integer({ min: -50, max: 50 }), { nil: null }), {
          minLength: 5,
          maxLength: 5,
        }),
        fc.constantFrom<RuleOp[]>('>=', '>', '<=', '<', '=', '!='),
        fc.integer({ min: -10, max: 10 }),
        (values, op, target) => {
          const f = trackedWorkbook();
          values.forEach((v, i) => edit(f, i, 0, v));
          const rule = { ...atLeastZero(f), op, value: target };
          const result = checkRule(f.repo.store, getWorkingSnapshot(f.repo), rule);
          const numbers = values.filter((v): v is number => v !== null);
          const bad = numbers.filter((v) => !compareOp(v, op, target));
          expect(result.status).toBe(bad.length === 0 ? 'pass' : 'fail');
          expect(result.failing.map((c) => c.value)).toEqual(bad);
          expect(result.checked).toBe(numbers.length);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('property: the version found is the first one on the line where the rule fails', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -3, max: 3 }), { minLength: 1, maxLength: 12 }),
        (vals) => {
          const f = trackedWorkbook();
          const versions: Hash[] = [];
          // A5 takes each value in turn; a monotone story: once negative, it stays negative.
          let seenNegative = false;
          for (const [i, v] of vals.entries()) {
            seenNegative ||= v < 0;
            edit(f, 4, 0, seenNegative ? -(i + 1) : i + 1);
            versions.push(save(f, `v${i}`));
          }
          const rule = atLeastZero(f);
          const origin = ruleOrigin(f.repo.store, headCommitHash(f.repo), rule);
          const firstBad = vals.findIndex((v) => v < 0);
          if (firstBad < 0) expect(origin).toEqual({ status: 'passing' });
          else expect(origin).toMatchObject({ status: 'found', commit: versions[firstBad] });
        },
      ),
      { numRuns: 40 },
    );
  });
});
