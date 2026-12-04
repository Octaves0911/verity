import { canonicalize } from './canonical';
import { sha256Hex } from './sha256';
import type { Hash, VerityObject } from './types';

/**
 * Content-addressed object store.
 *
 * The interface is synchronous so the engine stays a set of pure functions. Persistent
 * backends (IndexedDB) load into memory on open and flush new objects when a commit is
 * written; see the persistence layer.
 */
export interface ObjectStore {
  /** Stores an object and returns its hash. Storing the same content twice is a no-op. */
  put(object: VerityObject): Hash;
  get(hash: Hash): VerityObject | undefined;
  has(hash: Hash): boolean;
  /** Number of distinct objects stored. */
  readonly size: number;
  /** All stored hashes, in insertion order. */
  hashes(): Hash[];
}

/** Hash of an object: SHA-256 over its canonical serialization. */
export function hashObject(object: VerityObject): Hash {
  return sha256Hex(canonicalize(object));
}

export class MemoryObjectStore implements ObjectStore {
  // Objects are kept as canonical strings, so callers can never mutate stored state.
  private readonly objects = new Map<Hash, string>();

  /** Restores a store from `entries()` output, for example when loading from IndexedDB. */
  constructor(entries?: Iterable<readonly [Hash, string]>) {
    if (entries) for (const [hash, serialized] of entries) this.objects.set(hash, serialized);
  }

  /** Raw (hash, canonical JSON) pairs, for persistence and integrity tests. */
  entries(): Array<[Hash, string]> {
    return [...this.objects.entries()];
  }

  put(object: VerityObject): Hash {
    const serialized = canonicalize(object);
    const hash = sha256Hex(serialized);
    if (!this.objects.has(hash)) this.objects.set(hash, serialized);
    return hash;
  }

  /**
   * Adds objects given as (hash, canonical JSON) pairs, for example from another repository.
   * Each hash is checked against its content, so a damaged or forged pair is refused.
   * Returns how many were new.
   */
  addRaw(entries: Iterable<readonly [Hash, string]>): number {
    let added = 0;
    for (const [hash, serialized] of entries) {
      if (this.objects.has(hash)) continue;
      if (sha256Hex(serialized) !== hash)
        throw new Error(`Object ${hash} does not match its content`);
      this.objects.set(hash, serialized);
      added++;
    }
    return added;
  }

  get(hash: Hash): VerityObject | undefined {
    const serialized = this.objects.get(hash);
    return serialized === undefined ? undefined : (JSON.parse(serialized) as VerityObject);
  }

  has(hash: Hash): boolean {
    return this.objects.has(hash);
  }

  /** The stored canonical JSON for a hash, without parsing it. */
  getRaw(hash: Hash): string | undefined {
    return this.objects.get(hash);
  }

  get size(): number {
    return this.objects.size;
  }

  hashes(): Hash[] {
    return [...this.objects.keys()];
  }
}

/** Reads an object and asserts its type. */
export function getTyped<T extends VerityObject['type']>(
  store: ObjectStore,
  hash: Hash,
  type: T,
): Extract<VerityObject, { type: T }> {
  const object = store.get(hash);
  if (!object) throw new Error(`Object not found: ${hash}`);
  if (object.type !== type) {
    throw new Error(`Expected ${type} object at ${hash}, found ${object.type}`);
  }
  return object as Extract<VerityObject, { type: T }>;
}
