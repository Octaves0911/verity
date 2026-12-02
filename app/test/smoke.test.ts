import { describe, expect, it } from 'vitest';
import { ENGINE_NAME } from '@verity/core';

describe('app smoke', () => {
  it('can import the engine package', () => {
    expect(ENGINE_NAME).toBe('verity-core');
  });
});
