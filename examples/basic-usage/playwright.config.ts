import { devices } from '@playwright/test';
import { defineConfig } from 'playwright-self-healing/fixtures';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,

  // ── Add the self-healing reporter alongside Playwright's HTML reporter ──
  reporter: [
    ['html', { open: 'never' }],
    ['playwright-self-healing/reporter'],
  ],

  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',

    // ── Self-healing configuration (optional — defaults work well) ──
    // Uncomment to customize:
    //
    // healingConfig: {
    //   confidenceThreshold: 0.80,    // Stricter: only heal at 80%+ confidence
    //   maxHealsPerTest: 2,           // Allow fewer heals per test
    //   verbose: true,                // Print heal details to console
    //   similarityWeights: {
    //     textContent: 0.35,          // Increase text weight for content-heavy apps
    //     attributes: 0.25,
    //     structure: 0.15,
    //     tagName: 0.10,
    //     visualPosition: 0.10,
    //     ariaRole: 0.05,
    //   },
    // },
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
