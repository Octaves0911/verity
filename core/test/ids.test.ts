import { describe, expect, it } from 'vitest';
import {
  createIdGenerator,
  createSequentialIdGenerator,
  isValidId,
  newId,
} from '../src/index';

describe('ids', () => {
  it('generates valid, unique, increasing IDs', () => {
    const ids = Array.from({ length: 2000 }, () => newId());
    expect(ids.every(isValidId)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });

  it('stays monotonic within one millisecond and when the clock goes backwards', () => {
    const times = [1000, 1000, 1000, 900, 1001];
    let i = 0;
    const gen = createIdGenerator({
      now: () => times[i++]!,
      random: () => new Uint8Array(16).fill(5),
    });
    const ids = times.map(() => gen());
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('sequential generator produces valid unique IDs', () => {
    const gen = createSequentialIdGenerator('R');
    const ids = Array.from({ length: 100 }, () => gen());
    expect(ids.every(isValidId)).toBe(true);
    expect(new Set(ids).size).toBe(100);
  });
});
