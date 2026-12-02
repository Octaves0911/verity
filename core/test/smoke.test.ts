import { describe, expect, it } from 'vitest';
import { ENGINE_NAME } from '../src/index';

describe('core smoke', () => {
  it('exports the engine name', () => {
    expect(ENGINE_NAME).toBe('verity-core');
  });
});
