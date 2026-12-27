import { devices } from '@playwright/test';
import { defineConfig } from './src/fixtures';
import { defineHealingConfig } from './src/config';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    healingConfig: defineHealingConfig({
      dbPath: '.healing-data/e2e-snapshots.db',
      timeout: 3000,
      probeTimeout: 250,
    }),
  },
  webServer: {
    command: 'node tests/e2e/server.js',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox-smoke', testMatch: /smoke\.spec\.ts/, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit-smoke', testMatch: /smoke\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
  ],
});
