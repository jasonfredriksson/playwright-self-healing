/**
 * playwright-self-healing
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
 * See README.md or https://github.com/YOUR_USERNAME/playwright-self-healing
 *
 * @packageDocumentation
 */

// Core classes
export { HealablePage, HealableLocator } from './healable-page';
export { HealingEngine } from './healing-engine';
export { SnapshotStore } from './snapshot-store';
export { SelfHealingReporter } from './reporter';

// Scoring
export { computeSimilarity } from './similarity';

// Selector helpers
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

// Fixtures
export { test, expect, createHealablePage } from './fixtures';

// Configuration
export {
  HealingConfig,
  SimilarityWeights,
  DEFAULT_CONFIG,
  createConfig,
} from './config';

// Types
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
