import { hashObject } from '../store';
import type { Hash } from '../types';
import type { Repo } from './types';

export type IntegrityProblemKind = 'missing' | 'hash-mismatch' | 'wrong-type';

export interface IntegrityProblem {
  kind: IntegrityProblemKind;
  hash: Hash;
  /** The object that references `hash`, or a root label such as "branch/main". */
  referencedBy: string;
  detail: string;
}

export interface IntegrityReport {
  ok: boolean;
  checkedObjects: number;
  /** Hashes of every object that was reached and examined. */
  reachable: Hash[];
  problems: IntegrityProblem[];
}

/**
 * Re-verifies every object reachable from a branch, the HEAD or the working tree:
 * the object exists, hashes to its own key, and has the type its referrer expects.
 *
 * Because each commit's hash covers its parents' hashes and its snapshot, a changed or removed
 * historical object always shows up as a problem in the chain above it.
 */
export function verifyIntegrity(repo: Repo): IntegrityReport {
  const problems: IntegrityProblem[] = [];
  const visited = new Set<Hash>();
  const stack: Array<{ hash: Hash; expect: string; from: string }> = [];

  for (const [name, tip] of Object.entries(repo.refs.branches)) {
    stack.push({ hash: tip, expect: 'commit', from: `branch/${name}` });
  }
  if (repo.refs.head?.kind === 'detached') {
    stack.push({ hash: repo.refs.head.commit, expect: 'commit', from: 'HEAD' });
  }
  if (repo.refs.working !== null) {
    stack.push({ hash: repo.refs.working, expect: 'snapshot', from: 'working tree' });
  }

  while (stack.length > 0) {
    const { hash, expect, from } = stack.pop()!;
    if (visited.has(hash)) continue;
    visited.add(hash);

    const object = repo.store.get(hash);
    if (!object) {
      problems.push({ kind: 'missing', hash, referencedBy: from, detail: `Missing ${expect}` });
      continue;
    }
    if (hashObject(object) !== hash) {
      problems.push({
        kind: 'hash-mismatch',
        hash,
        referencedBy: from,
        detail: `Content of this ${object.type} does not match its hash`,
      });
      continue;
    }
    if (object.type !== expect) {
      problems.push({
        kind: 'wrong-type',
        hash,
        referencedBy: from,
        detail: `Expected ${expect} but found ${object.type}`,
      });
      continue;
    }

    switch (object.type) {
      case 'commit':
        stack.push({ hash: object.snapshot, expect: 'snapshot', from: `commit ${hash}` });
        for (const parent of object.parents) {
          stack.push({ hash: parent, expect: 'commit', from: `commit ${hash}` });
        }
        break;
      case 'snapshot':
        for (const sheetHash of Object.values(object.sheets)) {
          stack.push({ hash: sheetHash, expect: 'sheet', from: `snapshot ${hash}` });
        }
        break;
      case 'sheet':
        stack.push({ hash: object.rows, expect: 'axis', from: `sheet ${hash}` });
        stack.push({ hash: object.cols, expect: 'axis', from: `sheet ${hash}` });
        for (const bucketHash of Object.values(object.buckets)) {
          stack.push({ hash: bucketHash, expect: 'bucket', from: `sheet ${hash}` });
        }
        break;
      case 'bucket':
        for (const rowHash of Object.values(object.rows)) {
          stack.push({ hash: rowHash, expect: 'row', from: `bucket ${hash}` });
        }
        break;
      case 'row':
        for (const cellHash of Object.values(object.cells)) {
          stack.push({ hash: cellHash, expect: 'cell', from: `row ${hash}` });
        }
        break;
      case 'cell':
      case 'axis':
        break;
    }
  }

  return {
    ok: problems.length === 0,
    checkedObjects: visited.size,
    reachable: [...visited],
    problems,
  };
}
