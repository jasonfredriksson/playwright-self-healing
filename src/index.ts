/**
 * PSH (playwright-self-healing)
 *
 * Self-healing locator framework for Playwright. Recovers from broken
 * selectors using DOM similarity scoring while never masking real bugs.
 *
 * ── Quick Start (Page Object Model) ──
 *
 * 1. Install:
 *    npm install playwright-self-healing
 *
 * 2. Write a page object (locators declared inside the class, not in tests):
 *
 *    // pages/LoginPage.ts
 *    import { BasePage } from 'playwright-self-healing';
 *
 *    export class LoginPage extends BasePage {
 *      get customerLogin() {
 *        return this.healablePage.getByRole('button', { name: 'Customer Login' });
 *      }
 *      async navigate() { await this.healablePage.goto('/'); }
 *      async clickCustomerLogin() {
 *        await this.customerLogin.click();
 *        await this.page.waitForURL('**\/customer');
 *      }
 *    }
 *
 * 3. Register page objects as fixtures:
 *
 *    // tests/fixtures.ts
 *    import { definePageObjects, expect } from 'playwright-self-healing/fixtures';
 *    import { LoginPage } from '../pages/LoginPage';
 *    export const test = definePageObjects({
 *      loginPage: (healablePage) => new LoginPage(healablePage),
 *    });
 *    export { expect };
 *
 * 4. Write tests in terms of user actions, not selectors:
 *
 *    import { test, expect } from './fixtures';
 *    test('login', async ({ loginPage }) => {
 *      await loginPage.navigate();
 *      await loginPage.clickCustomerLogin();
 *    });
 *
 * See README.md or https://github.com/jasonfredriksson/playwright-self-healing
 *
 * @packageDocumentation
 */

export { HealablePage, HealableLocator, HealableFrame } from './healable-page';
export { BasePage } from './base-page';
export { HealingEngine } from './healing-engine';
export { SnapshotStore } from './snapshot-store';
export { SelfHealingReporter } from './reporter';
export type {
  SelfHealingReporterOptions,
  ReportedHealingEvent,
  StrictReviewSummary,
} from './reporter';

export {
  DEFAULT_APPROVED_HEALS_PATH,
  DEFAULT_REPORT_PATH,
  approveHealsFromReport,
  evaluateStrictReview,
  findUnreviewedHeals,
  healApprovalKey,
  isHealApproved,
  readApprovedHeals,
  writeApprovedHeals,
} from './approved-heals';
export type {
  ApprovedHeal,
  ApproveFromReportResult,
  HealLike,
  StrictReviewResult,
} from './approved-heals';

export { buildSuggestedPatch, findLocatorDeclaration, healedSelectorToExpression } from './patch-suggestions';
export type { SuggestedPatch } from './patch-suggestions';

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

export {
  test,
  expect,
  createHealablePage,
  defineConfig,
  definePageObjects,
} from './fixtures';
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
