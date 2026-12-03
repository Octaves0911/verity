import { defineConfig } from '@playwright/test';

const PORT = 3100;

/** End-to-end tests run against the production build in the installed Chrome. */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  // One retry for browser start-up hiccups (seen once in 48 runs: a context that took over a
  // minute to open). A test that only passes on retry is still reported as "flaky".
  retries: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: process.env.PW_CHANNEL ?? 'chrome',
    headless: true,
  },
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/lab`,
    reuseExistingServer: false,
    timeout: 60_000,
    // Never call a real AI from tests: the AI tests stand in for /api/ai themselves.
    env: { VERITY_AI_DISABLED: '1' },
  },
});
