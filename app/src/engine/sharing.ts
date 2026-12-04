import { objectChildren, type Hash, type ObjectStore } from '@verity/core';
import { MemoryObjectStore } from '@verity/core';

/** Hashes of the objects reachable from `roots` in `from` that `to` does not have yet. */
function missing(from: ObjectStore, to: ObjectStore | null, roots: Hash[]): Hash[] {
  const out: Hash[] = [];
  const seen = new Set<Hash>();
  const stack = [...roots];
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash)) continue;
    seen.add(hash);
    // A stored workbook is closed under "children", so an object the other side has brings
    // everything below it with it.
    if (to?.has(hash)) continue;
    const object = from.get(hash);
    if (!object) continue;
    out.push(hash);
    stack.push(...objectChildren(object));
  }
  return out;
}

function rawOf(store: ObjectStore, hash: Hash): string {
  const raw = (store as MemoryObjectStore).getRaw?.(hash);
  if (raw === undefined) throw new Error(`Object ${hash} is not stored`);
  return raw;
}

/** A new store holding everything reachable from `roots` (a clone's starting point). */
export function copyReachable(from: ObjectStore, roots: Hash[]): MemoryObjectStore {
  return new MemoryObjectStore(missing(from, null, roots).map((h) => [h, rawOf(from, h)] as const));
}

/**
 * Copies into `to` what is reachable from `roots` in `from` and not there yet ("fetch" and
 * "push"). Every object is checked against its hash on the way in. Returns how many were new.
 */
export function transfer(from: ObjectStore, to: MemoryObjectStore, roots: Hash[]): number {
  return to.addRaw(missing(from, to, roots).map((h) => [h, rawOf(from, h)] as const));
}
