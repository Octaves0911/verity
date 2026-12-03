import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  commit,
  createBranch,
  createRepo,
  MemoryObjectStore,
  RepoError,
  setCell,
  switchBranch,
  updateWorking,
  verifyIntegrity,
  type Repo,
} from '../src/index';
import { alice, trackedWorkbook } from './repo-fixture';

type Op =
  | { k: 'edit'; r: number; c: number; v: number }
  | { k: 'commit' }
  | { k: 'branch'; n: number }
  | { k: 'switch'; n: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant('edit' as const),
      r: fc.nat(4),
      c: fc.nat(2),
      v: fc.integer({ min: -9, max: 9 }),
    }),
  },
  { weight: 3, arbitrary: fc.constant({ k: 'commit' as const }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('branch' as const), n: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('switch' as const), n: fc.nat(3) }) },
);

/** Builds a random history. Expected refusals (nothing to save, dirty switch) are ignored. */
function buildHistory(ops: Op[]): Repo {
  const f = trackedWorkbook();
  for (const op of ops) {
    try {
      if (op.k === 'edit') {
        updateWorking(f.repo, (store, snap) =>
          setCell(store, snap, f.sheet.id, f.rows[op.r]!, f.cols[op.c]!, { value: op.v }),
        );
      } else if (op.k === 'commit') {
        commit(f.repo, { message: `commit ${f.repo.refs.reflog.length}`, author: alice });
      } else if (op.k === 'branch') {
        createBranch(f.repo, `b${op.n}`);
      } else {
        switchBranch(f.repo, `b${op.n}`);
      }
    } catch (error) {
      if (!(error instanceof RepoError)) throw error;
    }
  }
  return f.repo;
}

function withStore(repo: Repo, entries: Array<[string, string]>): Repo {
  return createRepo({ store: new MemoryObjectStore(entries), refs: repo.refs, now: repo.now });
}

describe('P13: integrity chain', () => {
  it('P13: every history verifies, and changing or removing any reachable object breaks it', () => {
    fc.assert(
      fc.property(
        fc.array(opArb, { maxLength: 30 }),
        fc.nat(),
        fc.constantFrom('alter', 'remove', 'rekey'),
        (ops, pick, mode) => {
          const repo = buildHistory(ops);
          const report = verifyIntegrity(repo);
          expect(report.problems).toEqual([]);
          expect(report.ok).toBe(true);

          const victim = report.reachable[pick % report.reachable.length]!;
          const entries = (repo.store as MemoryObjectStore).entries();
          let tampered: Array<[string, string]>;

          if (mode === 'remove') {
            tampered = entries.filter(([hash]) => hash !== victim);
          } else {
            const [, serialized] = entries.find(([hash]) => hash === victim)!;
            const altered = JSON.stringify({ ...JSON.parse(serialized), tampered: 1 });
            if (mode === 'alter') {
              // Same key, different content.
              tampered = entries.map(([hash, s]) =>
                hash === victim ? [hash, altered] : [hash, s],
              );
            } else {
              // Re-keyed under the altered content's own hash: the referrer no longer finds it.
              const scratch = new MemoryObjectStore();
              const newHash = scratch.put(JSON.parse(altered));
              tampered = entries.filter(([hash]) => hash !== victim).concat([[newHash, altered]]);
            }
          }

          const result = verifyIntegrity(withStore(repo, tampered));
          expect(result.ok).toBe(false);
          expect(result.problems.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('reports what is wrong and where', () => {
    const f = trackedWorkbook();
    updateWorking(f.repo, (store, snap) =>
      setCell(store, snap, f.sheet.id, f.rows[0]!, f.cols[0]!, { value: 1 }),
    );
    const second = commit(f.repo, { message: 'second', author: alice });
    const entries = (f.repo.store as MemoryObjectStore).entries();
    const result = verifyIntegrity(
      withStore(
        f.repo,
        entries.filter(([h]) => h !== f.firstCommit),
      ),
    );
    expect(result.problems).toEqual([
      expect.objectContaining({
        kind: 'missing',
        hash: f.firstCommit,
        referencedBy: `commit ${second}`,
      }),
    ]);
  });
});
