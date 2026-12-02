import { describe, expect, it } from 'vitest';
import { canonicalize } from '../src/index';

describe('canonicalize', () => {
  it('sorts keys at every depth', () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it('omits undefined properties', () => {
    expect(canonicalize({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it('normalizes negative zero', () => {
    expect(canonicalize(-0)).toBe('0');
    expect(canonicalize([0, -0])).toBe('[0,0]');
  });

  it('rejects non-finite numbers and undefined array items', () => {
    expect(() => canonicalize(NaN)).toThrow();
    expect(() => canonicalize(Infinity)).toThrow();
    expect(() => canonicalize([undefined])).toThrow();
  });

  it('is insensitive to insertion order', () => {
    const a: Record<string, number> = {};
    a.x = 1;
    a.y = 2;
    const b: Record<string, number> = {};
    b.y = 2;
    b.x = 1;
    expect(canonicalize(a)).toBe(canonicalize(b));
  });
});
