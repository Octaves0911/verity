import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  commit,
  createSequentialIdGenerator,
  getCellHash,
  getCommit,
  getSheet,
  getSnapshot,
  headCommitHash,
  init,
  RepoError,
  revertCommit,
  updateWorking,
  verifyIntegrity,
  type Hash,
  type Repo,
  type WorkbookData,
} from '../src/index';
import { workbookArb } from './arbitraries';
import { applyOp, opArb, type Op, type OpKind } from './diff-helpers';
import { alice, testRepo } from './repo-fixture';

const KINDS: OpKind[] = [
  'setCell',
  'setCell',
  'setCell',
  'setCell',
  'clearCell',
  'insR',
  'insC',
  'delR',
  'delC',
  'movR',
  'movC',
  'rename',
  'addSheet',
  'delSheet',
  'reorder',
  'namedRange',
];

/** One saved version per op (ops that change nothing are skipped). */
function history(workbook: WorkbookData, ops: Op[]): { repo: Repo; commits: Hash[] } {
  const repo = testRepo();
  const first = init(repo, workbook, { author: alice });
  const commits = [first];
  const newId = createSequentialIdGenerator('H');
  for (const op of ops) {
    updateWorking(repo, (store, snap) => applyOp(store, snap, op, newId));
    try {
      commits.push(commit(repo, { message: `step ${commits.length}`, author: alice }));
    } catch (error) {
      if (!(error instanceof RepoError) || error.code !== 'NOTHING_TO_COMMIT') throw error;
    }
  }
  return { repo, commits };
}

const scenarioArb = fc.tuple(workbookArb, fc.array(opArb(KINDS), { maxLength: 8 }), fc.nat());

describe('revert properties', () => {
  it('undoing the latest version always gives back the version before it', () => {
    fc.assert(
      fc.property(scenarioArb, ([workbook, ops]) => {
        const { repo, commits } = history(workbook, ops);
        if (commits.length < 2) return;
        const tip = headCommitHash(repo);
        const parent = getCommit(repo.store, tip).parents[0]!;
        const outcome = revertCommit(repo, tip, { author: alice });
        expect(outcome.status).toBe('reverted');
        if (outcome.status === 'reverted') {
          expect(getCommit(repo.store, outcome.commit).snapshot).toBe(
            getCommit(repo.store, parent).snapshot,
          );
        }
        expect(verifyIntegrity(repo).ok).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('P9: undoing an undo restores the state from before the first undo', () => {
    fc.assert(
      fc.property(scenarioArb, ([workbook, ops, pick]) => {
        const { repo, commits } = history(workbook, ops);
        if (commits.length < 2) return;
        const target = commits[1 + (pick % (commits.length - 1))]!;
        const original = getCommit(repo.store, headCommitHash(repo)).snapshot;

        const undo = revertCommit(repo, target, { author: alice });
        if (undo.status !== 'reverted') return; // conflicts, or nothing to undo
        const redo = revertCommit(repo, undo.commit, { author: alice });
        expect(redo.status).toBe('reverted');
        expect(getCommit(repo.store, headCommitHash(repo)).snapshot).toBe(original);
      }),
      { numRuns: 400 },
    );
  });

  it('an undo only changes cells that the undone version itself changed', () => {
    fc.assert(
      fc.property(scenarioArb, ([workbook, ops, pick]) => {
        const { repo, commits } = history(workbook, ops);
        if (commits.length < 2) return;
        const index = 1 + (pick % (commits.length - 1));
        const target = commits[index]!;
        const head = getCommit(repo.store, headCommitHash(repo)).snapshot;
        const undo = revertCommit(repo, target, { author: alice });
        if (undo.status !== 'reverted') return;

        const result = undo.result.snapshot;
        const parent = getCommit(repo.store, commits[index - 1]!).snapshot;
        const changed = getCommit(repo.store, target).snapshot;
        const common = (a: Hash, b: Hash) =>
          getSnapshot(repo.store, a).sheetOrder.filter(
            (id) => getSnapshot(repo.store, b).sheets[id],
          );
        for (const sheetId of common(head, result)) {
          if (
            !getSnapshot(repo.store, parent).sheets[sheetId] ||
            !getSnapshot(repo.store, changed).sheets[sheetId]
          )
            continue;
          const sh = getSheet(repo.store, head, sheetId);
          const sr = getSheet(repo.store, result, sheetId);
          const sp = getSheet(repo.store, parent, sheetId);
          const sc = getSheet(repo.store, changed, sheetId);
          const rows = sr.rows.filter(
            (r) => sh.rows.includes(r) && sp.rows.includes(r) && sc.rows.includes(r),
          );
          const cols = sr.cols.filter(
            (c) => sh.cols.includes(c) && sp.cols.includes(c) && sc.cols.includes(c),
          );
          for (const row of rows) {
            for (const col of cols) {
              const h = getCellHash(repo.store, sh.buckets, row, col);
              const r = getCellHash(repo.store, sr.buckets, row, col);
              if (h === r) continue;
              // This cell moved, so the undone version must have changed it.
              expect(getCellHash(repo.store, sp.buckets, row, col)).not.toBe(
                getCellHash(repo.store, sc.buckets, row, col),
              );
            }
          }
        }
      }),
      { numRuns: 400 },
    );
  });
});
