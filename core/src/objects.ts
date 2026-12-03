import type { Hash, VerityObject } from './types';

/** Hashes an object points at directly. Used to walk everything reachable from a commit. */
export function objectChildren(object: VerityObject): Hash[] {
  switch (object.type) {
    case 'commit':
      return [object.snapshot, ...object.parents];
    case 'snapshot':
      return Object.values(object.sheets);
    case 'sheet':
      return [object.rows, object.cols, ...Object.values(object.buckets)];
    case 'bucket':
      return Object.values(object.rows);
    case 'row':
      return Object.values(object.cells);
    case 'axis':
    case 'cell':
      return [];
  }
}
