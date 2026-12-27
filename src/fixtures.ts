/**
 * Self-Healing Playwright Fixture
 *
 * Provides a `healablePage` fixture plus a `definePageObjects()` helper to
 * register Page Object Model classes as typed Playwright fixtures.
 *
 * Usage:
 *   // fixtures.ts
 *   import { definePageObjects, expect } from 'playwright-self-healing/fixtures';
 *   import { LoginPage } from '../pages/LoginPage';
 *
 *   export const test = definePageObjects({
 *     loginPage: (healablePage) => new LoginPage(healablePage),
 *   });
 *   export { expect };
 *
 *   // my.spec.ts
 *   import { test, expect } from './fixtures';
 *   test('login', async ({ loginPage }) => {
 *     await loginPage.navigate();
 *     await loginPage.clickCustomerLogin();
 *   });
 */

import {
  test as base,
  expect,
  defineConfig as playwrightDefineConfig,
  PlaywrightTestConfig,
} from '@playwright/test';
import { HealablePage } from './healable-page';
import { HealingEngine } from './healing-engine';
import { SnapshotStore } from './snapshot-store';
import { createConfig, HealingConfig } from './config';
import { normalizeTestFile } from './paths';
import { getRunId } from './run-id';

export type HealingFixtures = {
  /** A Page wrapper with self-healing locator capabilities. */
  healablePage: HealablePage;
};

export type HealingWorkerFixtures = {
  /** Override healing config per-project or globally. */
  healingConfig: Partial<HealingConfig>;
  /** Worker-scoped snapshot store. Closed when the worker exits. */
  healingStore: SnapshotStore;
  /** Worker-scoped healing engine bound to the worker store. */
  healingEngine: HealingEngine;
};

export const test = base.extend<HealingFixtures, HealingWorkerFixtures>({
  healingConfig: [{}, { option: true, scope: 'worker' }],

  healingStore: [async ({ healingConfig }, use) => {
    const config = createConfig(healingConfig);
    const store = new SnapshotStore(config.dbPath, config.storage);
    getRunId(config.dbPath);
    await use(store);
    store.close();
  }, { scope: 'worker' }],

  healingEngine: [async ({ healingConfig, healingStore }, use) => {
    const engine = new HealingEngine(createConfig(healingConfig), healingStore);
    await use(engine);
  }, { scope: 'worker' }],

  healablePage: async ({ page, healingConfig, healingEngine }, use, testInfo) => {
    const config = createConfig(healingConfig);
    healingEngine.resetTestCounter();

    const healablePage = new HealablePage(
      page,
      healingEngine,
      config,
      normalizeTestFile(testInfo.file),
      testInfo.title
    );

    await use(healablePage);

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
 * Typed Playwright config helper so `healingConfig` typechecks in TypeScript projects.
 */
export function defineConfig(
  config: PlaywrightTestConfig<HealingFixtures, HealingWorkerFixtures>
) {
  return playwrightDefineConfig(config);
}

/**
 * Register page object factories as typed Playwright fixtures.
 *
 * Each factory receives the test-scoped `healablePage` and returns a page
 * object instance. The returned test type exposes each key as a fixture, so
 * tests can destructure page objects directly:
 *
 *   export const test = definePageObjects({
 *     loginPage: (healablePage) => new LoginPage(healablePage),
 *     customerPage: (healablePage) => new CustomerPage(healablePage),
 *   });
 *
 *   test('login', async ({ loginPage, customerPage }) => { ... });
 *
 * Call `.extend()` on the returned test to add further custom fixtures.
 */
export function definePageObjects<
  T extends Record<string, (healablePage: HealablePage) => unknown>
>(factories: T) {
  type PageObjectFixtures = { [K in keyof T]: ReturnType<T[K]> };

  const extensions: Record<string, unknown> = {};
  for (const [name, factory] of Object.entries(factories)) {
    extensions[name] = async (
      { healablePage }: HealingFixtures,
      use: (value: unknown) => Promise<void>
    ) => {
      await use(factory(healablePage));
    };
  }

  return test.extend<PageObjectFixtures>(extensions as never);
}

/**
 * Helper to create a standalone HealablePage without fixtures.
 * Call `healable.dispose()` when finished so the SQLite connection is closed.
 */
export function createHealablePage(
  page: import('@playwright/test').Page,
  options: {
    testFile: string;
    testName: string;
    config?: Partial<HealingConfig>;
    store?: SnapshotStore;
  }
): HealablePage {
  const config = createConfig(options.config);
  const ownsStore = !options.store;
  const store = options.store ?? new SnapshotStore(config.dbPath, config.storage);
  const engine = new HealingEngine(config, store);

  return new HealablePage(
    page,
    engine,
    config,
    normalizeTestFile(options.testFile),
    options.testName,
    ownsStore ? () => store.close() : undefined
  );
}
