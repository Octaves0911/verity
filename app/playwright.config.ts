import { defineConfig } from '@playwright/test';

const PORT = 3100;

/** End-to-end tests run against the production build in the installed Chrome. */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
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
  },
});
