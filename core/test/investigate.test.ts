import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bisect,
  bisectPath,
  cellAt,
  cellHistory,
  commit,
  createBranch,
  getCommit,
  getTyped,
  headCommitHash,
  insertRows,
  mergeBranch,
  setCell,
  switchBranch,
  updateWorking,
  type Hash,
} from '../src/index';
import { alice, bob, trackedWorkbook, type Fixture } from './repo-fixture';

function edit(f: Fixture, row: number, col: number, value: number | string | null) {
  updateWorking(f.repo, (store, snap) =>
    setCell(store, snap, f.sheet.id, f.rows[row]!, f.cols[col]!, value === null ? null : { value }),
  );
}
const save = (f: Fixture, message: string, author = alice): Hash =>
  commit(f.repo, { message, author });
const valueOf = (f: Fixture, hash: Hash | undefined) =>
  hash === undefined ? undefined : getTyped(f.repo.store, hash, 'cell').value;

describe('cellHistory (blame)', () => {
  it('lists the versions that changed a cell, newest first, and skips the others', () => {
    const f = trackedWorkbook();
    edit(f, 0, 0, 150);
    const raise = save(f, 'Raise A1');
    edit(f, 1, 0, 250);
    save(f, 'Only A2');
    edit(f, 0, 0, 175);
    const again = save(f, 'A1 again', bob);
    const head = headCommitHash(f.repo);
    const history = cellHistory(f.repo.store, head, f.sheet.id, f.rows[0]!, f.cols[0]!);
    expect(history.map((h) => h.commit)).toEqual([again, raise, f.firstCommit]);
    expect(history.map((h) => [valueOf(f, h.before), valueOf(f, h.after)])).toEqual([
      [150, 175],
      [100, 150],
      [undefined, 100],
    ]);
    expect(history[2]!.parent).toBeNull();
  });

  it('follows the cell by ID through row insertions, and records clearing it', () => {
    const f = trackedWorkbook();
    updateWorking(f.repo, (store, snap) => insertRows(store, snap, f.sheet.id, 0, ['NEW']));
    const moved = save(f, 'Insert a row on top');
    edit(f, 0, 0, null);
    const cleared = save(f, 'Clear it');
    const history = cellHistory(
      f.repo.store,
      headCommitHash(f.repo),
      f.sheet.id,
      f.rows[0]!,
      f.cols[0]!,
    );
    expect(history.map((h) => h.commit)).toEqual([cleared, f.firstCommit]);
    expect(history[0]!.after).toBeUndefined();
    expect(history.some((h) => h.commit === moved)).toBe(false);
  });

  it('credits a merged-in change to the version that made it, not the merge', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'idea');
    switchBranch(f.repo, 'idea');
    edit(f, 0, 0, 999);
    const idea = save(f, 'Idea: A1 to 999', bob);
    switchBranch(f.repo, 'main');
    edit(f, 1, 0, 1);
    save(f, 'Main: A2');
    const outcome = mergeBranch(f.repo, 'idea', { author: alice });
    expect(outcome.status).toBe('merged');
    const history = cellHistory(
      f.repo.store,
      headCommitHash(f.repo),
      f.sheet.id,
      f.rows[0]!,
      f.cols[0]!,
    );
    expect(history.map((h) => h.commit)).toEqual([idea, f.firstCommit]);
  });

  it('property: every entry is a real change, and they chain from the head content back', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            cell: fc.integer({ min: 0, max: 2 }),
            value: fc.integer({ min: 0, max: 3 }),
          }),
          {
            maxLength: 12,
          },
        ),
        (edits) => {
          const f = trackedWorkbook();
          for (const [i, e] of edits.entries()) {
            edit(f, e.cell, 0, e.value);
            try {
              save(f, `edit ${i}`);
            } catch {
              // Nothing changed: no version.
            }
          }
          const head = headCommitHash(f.repo);
          const at = (c: Hash) => cellAt(f.repo.store, c, f.sheet.id, f.rows[0]!, f.cols[0]!);
          const history = cellHistory(f.repo.store, head, f.sheet.id, f.rows[0]!, f.cols[0]!);
          let expected = at(head);
          for (const h of history) {
            expect(h.after).toBe(expected);
            expect(h.before).not.toBe(h.after);
            expect(at(h.commit)).toBe(h.after);
            if (h.parent) expect(at(h.parent)).toBe(h.before);
            expected = h.before;
          }
          expect(expected).toBeUndefined();
        },
      ),
      { numRuns: 60 },
    );
  });
});

/** A straight history of `n` versions after the first, A1 set to 1, 2, ..., n. */
function straightHistory(n: number): { f: Fixture; versions: Hash[] } {
  const f = trackedWorkbook();
  const versions: Hash[] = [];
  for (let i = 1; i <= n; i++) {
    edit(f, 0, 0, i);
    versions.push(save(f, `A1 = ${i}`));
  }
  return { f, versions };
}

const a1 = (f: Fixture, c: Hash) =>
  valueOf(f, cellAt(f.repo.store, c, f.sheet.id, f.rows[0]!, f.cols[0]!)) as number;

describe('bisect', () => {
  it('finds the version that broke a check in a few steps', () => {
    const { f, versions } = straightHistory(20);
    const result = bisect(
      f.repo.store,
      f.firstCommit,
      versions.at(-1)!,
      (c) => c === f.firstCommit || a1(f, c) < 13,
    );
    expect(result.status).toBe('found');
    if (result.status !== 'found') return;
    expect(result.firstBad).toBe(versions[12]);
    expect(result.lastGood).toBe(versions[11]);
    expect(result.searched).toBe(20);
    // Both ends, then at most ceil(log2(20)) = 5 midpoints.
    expect(result.steps.length).toBeLessThanOrEqual(7);
  });

  it('says so when the ends do not disagree, or are not in one history', () => {
    const { f, versions } = straightHistory(5);
    const last = versions.at(-1)!;
    expect(bisect(f.repo.store, f.firstCommit, last, () => true).status).toBe('bad-passes');
    expect(bisect(f.repo.store, f.firstCommit, last, (c) => c === last).status).toBe('bad-passes');
    expect(bisect(f.repo.store, f.firstCommit, last, () => false).status).toBe('good-fails');
    expect(bisect(f.repo.store, last, f.firstCommit, () => true).status).toBe('not-ancestor');
  });

  it('searches the main line when the good version came in through a merge', () => {
    const f = trackedWorkbook();
    createBranch(f.repo, 'side');
    switchBranch(f.repo, 'side');
    edit(f, 2, 0, 1);
    const sideGood = save(f, 'Side work');
    switchBranch(f.repo, 'main');
    edit(f, 1, 0, 2);
    save(f, 'Main work');
    const merge = mergeBranch(f.repo, 'side', { author: alice });
    expect(merge.status).toBe('merged');
    edit(f, 0, 0, 5);
    const after = save(f, 'After the merge');
    const path = bisectPath(f.repo.store, sideGood, after)!;
    if (merge.status !== 'merged') return;
    expect(path).toEqual([merge.commit, after]);
  });

  it('P11: bisect always returns the first bad commit on a monotone history', () => {
    fc.assert(
      fc.property(
        fc
          .integer({ min: 1, max: 40 })
          .chain((n) => fc.tuple(fc.constant(n), fc.integer({ min: 1, max: n }))),
        ([n, breaksAt]) => {
          const { f, versions } = straightHistory(n);
          let checks = 0;
          const result = bisect(f.repo.store, f.firstCommit, versions.at(-1)!, (c) => {
            checks++;
            // The first version (A1 = 100) is the one marked good.
            return c === f.firstCommit || a1(f, c) < breaksAt;
          });
          expect(result).toMatchObject({ status: 'found', firstBad: versions[breaksAt - 1] });
          expect(checks).toBeLessThanOrEqual(Math.ceil(Math.log2(n)) + 2);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('P11: on any history, the answer fails and the version before it passes', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 25 }), (verdicts) => {
        const { f, versions } = straightHistory(verdicts.length);
        verdicts[verdicts.length - 1] = false;
        const pass = (c: Hash) => (c === f.firstCommit ? true : verdicts[a1(f, c) - 1]!);
        const result = bisect(f.repo.store, f.firstCommit, versions.at(-1)!, pass);
        expect(result.status).toBe('found');
        if (result.status !== 'found') return;
        expect(pass(result.firstBad)).toBe(false);
        expect(pass(result.lastGood)).toBe(true);
        expect(getCommit(f.repo.store, result.firstBad).parents[0]).toBe(result.lastGood);
      }),
      { numRuns: 60 },
    );
  });
});
