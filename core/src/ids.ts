/**
 * Permanent identifiers for rows, columns, sheets and other entities.
 *
 * IDs are ULIDs: 26 Crockford base32 characters (10 for a millisecond timestamp,
 * 16 for randomness). They sort roughly by creation time and are never reused.
 */

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_LEN = 10;
const RANDOM_LEN = 16;

export interface IdGeneratorOptions {
  /** Millisecond clock. Defaults to `Date.now`. */
  now?: () => number;
  /** Returns `n` random bytes. Defaults to Web Crypto. */
  random?: (n: number) => Uint8Array;
}

function defaultRandom(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function encodeTime(time: number): string {
  let out = '';
  let t = time;
  for (let i = 0; i < TIME_LEN; i++) {
    out = ENCODING[t % 32]! + out;
    t = Math.floor(t / 32);
  }
  return out;
}

/**
 * Creates a monotonic ULID generator. Two IDs from the same generator are always
 * strictly increasing, even within the same millisecond.
 */
export function createIdGenerator(options: IdGeneratorOptions = {}): () => string {
  const now = options.now ?? Date.now;
  const random = options.random ?? defaultRandom;
  let lastTime = -1;
  let lastRandom: number[] = [];

  return () => {
    let time = now();
    if (time <= lastTime) {
      // Same millisecond (or clock went backwards): increment the previous random part.
      time = lastTime;
      const next = lastRandom.slice();
      let i = RANDOM_LEN - 1;
      while (i >= 0) {
        if (next[i]! < 31) {
          next[i] = next[i]! + 1;
          break;
        }
        next[i] = 0;
        i--;
      }
      if (i < 0) throw new Error('ID generator overflow within a single millisecond');
      lastRandom = next;
    } else {
      lastRandom = Array.from(random(RANDOM_LEN), (b) => b & 31);
    }
    lastTime = time;
    return encodeTime(time) + lastRandom.map((d) => ENCODING[d]!).join('');
  };
}

/** Default generator used by the app. */
export const newId: () => string = createIdGenerator();

/**
 * Deterministic generator for tests and samples. Produces valid-looking 26 character
 * IDs: `prefix` (padded) followed by a counter.
 */
export function createSequentialIdGenerator(prefix = 'T'): () => string {
  const tailLength = 8;
  let counter = 0;
  const cleanPrefix = prefix.toUpperCase().replace(/[^0-9A-HJKMNP-TV-Z]/g, '');
  return () => {
    counter++;
    let tail = '';
    let n = counter;
    for (let i = 0; i < tailLength; i++) {
      tail = ENCODING[n % 32]! + tail;
      n = Math.floor(n / 32);
    }
    return (cleanPrefix + '0'.repeat(26)).slice(0, 26 - tailLength) + tail;
  };
}

const ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export function isValidId(value: string): boolean {
  return ID_PATTERN.test(value);
}
