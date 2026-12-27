import { devices } from '@playwright/test';
import { defineConfig } from 'playwright-self-healing/fixtures';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,

  // The reporter is optional. Add it for an HTML dashboard of healing events.
  // Without it, heals are still tracked as Playwright test annotations.
  reporter: [
    ['html', { open: 'never' }],
    ['playwright-self-healing/reporter'],
  ],

  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'on-first-retry',

    // Healing defaults are tuned for most suites. Uncomment to customize:
    //
    // healingConfig: {
    //   confidenceThreshold: 0.80,
    //   maxHealsPerTest: 2,
    //   verbose: true,
    // },
  },

  webServer: {
    command: 'node server.js',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: !process.env.CI,
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
