/**
 * PSH (playwright-self-healing)
 *
 * Self-healing locator framework for Playwright.
 * Automatically recovers from broken selectors using intelligent
 * DOM comparison — while ensuring real bugs are never masked.
 *
 * ── Quick Start ──
 *
 * 1. Install:
 *    npm install playwright-self-healing
 *
 * 2. Import in your tests:
 *    import { test, expect } from 'playwright-self-healing/fixtures';
 *
 * 3. Use healablePage:
 *    test('example', async ({ healablePage }) => {
 *      await healablePage.goto('https://myapp.com');
 *      await healablePage.locator('#my-btn').click();
 *    });
 *
 * 4. Add the reporter to playwright.config.ts:
 *    reporter: [['html'], ['playwright-self-healing/reporter']],
 *
 * ── Documentation ──
 *
 * See README.md or https://github.com/jasonfredriksson/playwright-self-healing
 *
 * @packageDocumentation
 */

export { HealablePage, HealableLocator, HealableFrame } from './healable-page';
export { HealingEngine } from './healing-engine';
export { SnapshotStore } from './snapshot-store';
export { SelfHealingReporter } from './reporter';
export type { SelfHealingReporterOptions } from './reporter';

export { computeSimilarity } from './similarity';

export {
  selectorMatchesNoHealPattern,
  selectorMatchesAnyNoHealPattern,
} from './no-heal';
export {
  buildRoleSelector,
  buildTextSelector,
  buildLabelSelector,
  buildPlaceholderSelector,
} from './selector-utils';

export { test, expect, createHealablePage, defineConfig } from './fixtures';
export type { HealingFixtures, HealingWorkerFixtures } from './fixtures';

export {
  HealingConfig,
  SimilarityWeights,
  DEFAULT_CONFIG,
  createConfig,
  defineHealingConfig,
} from './config';
export type { StorageBackend } from './config';

export type {
  ElementSnapshot,
  CandidateElement,
  HealingResult,
  HealingEvent,
  ScoreBreakdown,
  BoundingBox,
  DOMContext,
  ParentInfo,
  SiblingInfo,
} from './types';
