import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('../app/src', import.meta.url)) },
  },
  test: { include: ['test/**/*.test.ts'] },
});
