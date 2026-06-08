/**
 * Self-Healing Playwright Fixture
 *
 * Provides a `healablePage` fixture for use in consumer tests.
 *
 * Usage:
 *   import { test, expect } from 'playwright-self-healing/fixtures';
 *
 *   test('my test', async ({ healablePage }) => {
 *     await healablePage.goto('https://example.com');
 *     await healablePage.locator('#my-button').click();
 *   });
 */

import { test as base, expect } from '@playwright/test';
import { HealablePage } from './healable-page';
import { HealingEngine } from './healing-engine';
import { SnapshotStore } from './snapshot-store';
import { createConfig, HealingConfig } from './config';

// ── Types ──

type HealingFixtures = {
  /** A Page wrapper with self-healing locator capabilities. */
  healablePage: HealablePage;
};

type HealingWorkerFixtures = {
  /** Override healing config per-project or globally. */
  healingConfig: Partial<HealingConfig>;
};

// ── Worker-scoped shared resources ──

let sharedStore: SnapshotStore | null = null;
let sharedEngine: HealingEngine | null = null;
let resolvedConfig: HealingConfig | null = null;

function getSharedResources(overrides: Partial<HealingConfig>) {
  if (!resolvedConfig) {
    resolvedConfig = createConfig(overrides);
  }
  if (!sharedStore) {
    sharedStore = new SnapshotStore(resolvedConfig.dbPath);
  }
  if (!sharedEngine) {
    sharedEngine = new HealingEngine(resolvedConfig, sharedStore);
  }
  return { config: resolvedConfig, store: sharedStore, engine: sharedEngine };
}

// ── Extended test fixture ──

export const test = base.extend<HealingFixtures, HealingWorkerFixtures>({
  // Worker-scoped config option — set in playwright.config.ts
  healingConfig: [{}, { option: true, scope: 'worker' }],

  healablePage: async ({ page, healingConfig }, use, testInfo) => {
    const { config, engine } = getSharedResources(healingConfig);

    // Reset per-test heal counter
    engine.resetTestCounter();

    const healablePage = new HealablePage(
      page,
      engine,
      config,
      testInfo.file,
      testInfo.title
    );

    await use(healablePage);

    // After test: attach healing events as annotations for the reporter
    const events = healablePage.getEvents();
    for (const event of events) {
      testInfo.annotations.push({
        type: 'self-healing',
        description: JSON.stringify(event),
      });
    }

    const reviewEvents = events.filter((e) => e.needsReview);
    if (reviewEvents.length > 0) {
      testInfo.annotations.push({
        type: 'warning',
        description: `${reviewEvents.length} locator heal(s) need manual review`,
      });
    }
  },
});

export { expect };

/**
 * Helper to create a standalone HealablePage without fixtures.
 * Useful for integration into existing test setups or custom frameworks.
 *
 * Usage:
 *   import { Page } from '@playwright/test';
 *   import { createHealablePage } from 'playwright-self-healing/fixtures';
 *
 *   const healable = createHealablePage(page, {
 *     testFile: __filename,
 *     testName: 'my test',
 *     config: { verbose: true },
 *   });
 */
export function createHealablePage(
  page: import('@playwright/test').Page,
  options: {
    testFile: string;
    testName: string;
    config?: Partial<HealingConfig>;
  }
): HealablePage {
  const config = createConfig(options.config);
  const store = new SnapshotStore(config.dbPath);
  const engine = new HealingEngine(config, store);

  return new HealablePage(
    page,
    engine,
    config,
    options.testFile,
    options.testName
  );
}
