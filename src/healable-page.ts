/**
 * HealablePage — a proxy wrapper around Playwright's Page object.
 *
 * This is the primary API surface of the framework. Instead of using
 * `page.locator()` directly, tests use `healablePage.locator()` which:
 *
 * 1. Tries the original selector
 * 2. On success → snapshots the element state for future healing
 * 3. On failure → invokes the healing engine to find a replacement
 *
 * IMPORTANT: This wrapper is transparent. All non-locator Page methods
 * are passed through unchanged. Assertions (expect) are NEVER healed.
 */

import { Page, Locator } from '@playwright/test';
import { HealingConfig } from './config';
import { HealingEngine } from './healing-engine';
import { HealingEvent, HealingResult } from './types';
import {
  buildLabelSelector,
  buildPlaceholderSelector,
  buildRoleSelector,
  buildTextSelector,
} from './selector-utils';

export class HealablePage {
  readonly page: Page;
  private engine: HealingEngine;
  private config: HealingConfig;
  private testFile: string;
  private testName: string;
  private events: HealingEvent[] = [];

  constructor(
    page: Page,
    engine: HealingEngine,
    config: HealingConfig,
    testFile: string,
    testName: string
  ) {
    this.page = page;
    this.engine = engine;
    this.config = config;
    this.testFile = testFile;
    this.testName = testName;
  }

  /**
   * Create a healable locator. This is the main entry point.
   *
   * Usage:
   *   const button = healablePage.locator('#submit-btn');
   *   await button.click();  // If #submit-btn fails, healing kicks in
   */
  locator(selector: string): HealableLocator {
    return new HealableLocator(
      this.page,
      selector,
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  /**
   * Shorthand healable locators for common Playwright methods.
   */
  getByRole(role: string, options?: { name?: string | RegExp; exact?: boolean }) {
    return this.locator(buildRoleSelector(role, options));
  }

  getByText(text: string | RegExp, options?: { exact?: boolean }) {
    return this.locator(buildTextSelector(text, options));
  }

  getByTestId(testId: string) {
    return this.locator(`[data-testid="${testId}"]`);
  }

  getByLabel(label: string | RegExp) {
    return this.locator(buildLabelSelector(label));
  }

  getByPlaceholder(placeholder: string | RegExp) {
    return this.locator(buildPlaceholderSelector(placeholder));
  }

  /** Record a healing event for the reporter. */
  recordEvent(event: HealingEvent): void {
    this.events.push(event);
  }

  /** Get all healing events from this page's test. */
  getEvents(): HealingEvent[] {
    return [...this.events];
  }

  // ── Pass-through methods ──
  // These delegate directly to the underlying Page object

  async goto(url: string, options?: any) {
    return this.page.goto(url, options);
  }

  async waitForLoadState(state?: any, options?: any) {
    return this.page.waitForLoadState(state, options);
  }

  async waitForURL(url: string | RegExp, options?: any) {
    return this.page.waitForURL(url, options);
  }

  async waitForTimeout(ms: number) {
    return this.page.waitForTimeout(ms);
  }

  async screenshot(options?: any) {
    return this.page.screenshot(options);
  }

  async title() {
    return this.page.title();
  }

  url() {
    return this.page.url();
  }

  async close() {
    return this.page.close();
  }

  async reload(options?: any) {
    return this.page.reload(options);
  }

  async goBack(options?: any) {
    return this.page.goBack(options);
  }

  async goForward(options?: any) {
    return this.page.goForward(options);
  }

  async evaluate<T>(fn: any, arg?: any): Promise<T> {
    return this.page.evaluate(fn, arg);
  }
}

/**
 * HealableLocator — wraps a Playwright Locator with healing capabilities.
 *
 * Intercepts action methods (click, fill, etc.) and adds:
 * - Pre-action: attempt the original locator
 * - On failure: invoke the healing engine
 * - On success: capture a snapshot for future healing
 */
export class HealableLocator {
  private page: Page;
  private originalSelector: string;
  private engine: HealingEngine;
  private config: HealingConfig;
  private testFile: string;
  private testName: string;
  private healablePage: HealablePage;
  private _resolvedLocator: Locator | null = null;

  constructor(
    page: Page,
    selector: string,
    engine: HealingEngine,
    config: HealingConfig,
    testFile: string,
    testName: string,
    healablePage: HealablePage
  ) {
    this.page = page;
    this.originalSelector = selector;
    this.engine = engine;
    this.config = config;
    this.testFile = testFile;
    this.testName = testName;
    this.healablePage = healablePage;
  }

  private actionTimeout(options?: { timeout?: number }): number {
    if (options && typeof options.timeout === 'number') {
      return options.timeout;
    }
    return this.config.timeout;
  }

  private async waitForAttached(locator: Locator, timeout: number): Promise<boolean> {
    if (timeout <= 0) {
      return (await locator.count()) > 0;
    }
    try {
      await locator.waitFor({ state: 'attached', timeout });
      return true;
    } catch {
      return false;
    }
  }

  private async snapshot(selector: string): Promise<void> {
    await this.engine.captureSnapshot(
      this.page,
      selector,
      this.testFile,
      this.testName
    );
  }

  /**
   * Attempt healing and, when a replacement is accepted, return that locator.
   * Review-tier matches are applied unless failOnReview is enabled.
   */
  private async tryHeal(): Promise<Locator | null> {
    if (!this.config.enabled) {
      return null;
    }

    if (this.config.verbose) {
      console.log(`\n[Self-Healing] Locator failed: "${this.originalSelector}". Attempting heal...`);
    }

    const result: HealingResult = await this.engine.attemptHeal(
      this.page,
      this.originalSelector,
      this.testFile,
      this.testName
    );

    this.healablePage.recordEvent({
      testFile: result.testFile,
      testName: result.testName,
      originalSelector: result.originalSelector,
      healedSelector: result.newSelector,
      confidence: result.confidence,
      needsReview: result.needsReview,
      healed: result.healed,
      explanation: result.explanation,
      scoreBreakdown: result.scoreBreakdown,
      timestamp: result.timestamp,
    });

    if (!result.healed || !result.newSelector) {
      return null;
    }

    if (result.needsReview && this.config.failOnReview) {
      throw new Error(
        `[Self-Healing] Locator "${this.originalSelector}" needs manual review.\n${result.explanation}`
      );
    }

    if (this.config.verbose) {
      const status = result.needsReview ? 'Needs review' : 'Healed';
      console.log(`[Self-Healing] ${status}: "${this.originalSelector}" → "${result.newSelector}"`);
      console.log(result.explanation);
    }

    const healedLocator = this.page.locator(result.newSelector);
    await this.snapshot(result.newSelector);
    this._resolvedLocator = healedLocator;
    return healedLocator;
  }

  /**
   * Resolve the locator: try original, heal if needed.
   * Returns a working Playwright Locator.
   */
  private async resolve(options?: { timeout?: number }): Promise<Locator> {
    if (this._resolvedLocator) return this._resolvedLocator;

    const timeout = this.actionTimeout(options);
    const probeTimeout = Math.min(this.config.probeTimeout, timeout);
    const locator = this.page.locator(this.originalSelector);
    const started = Date.now();

    if (await this.waitForAttached(locator, probeTimeout)) {
      await this.snapshot(this.originalSelector);
      this._resolvedLocator = locator;
      return locator;
    }

    const healed = await this.tryHeal();
    if (healed) {
      const remaining = Math.max(timeout - (Date.now() - started), this.config.probeTimeout);
      if (!(await this.waitForAttached(healed, remaining))) {
        throw new Error(
          `[Self-Healing] Healed locator "${this.originalSelector}" was found but did not attach in time.`
        );
      }
      return healed;
    }

    // Healing did not apply — keep waiting so slow-loading elements still succeed.
    const remaining = Math.max(0, timeout - (Date.now() - started));
    if (remaining > 0 && (await this.waitForAttached(locator, remaining))) {
      await this.snapshot(this.originalSelector);
      this._resolvedLocator = locator;
      return locator;
    }

    if (!this.config.enabled) {
      throw new Error(
        `[Self-Healing] Locator "${this.originalSelector}" not found and healing is disabled.`
      );
    }

    throw new Error(
      `[Self-Healing] Could not heal locator "${this.originalSelector}".`
    );
  }

  /**
   * Query-style resolution used by count()/isVisible().
   * Matches Playwright: absent elements yield 0 / false instead of throwing.
   */
  private async resolveForQuery(): Promise<Locator | null> {
    if (this._resolvedLocator) return this._resolvedLocator;

    const locator = this.page.locator(this.originalSelector);
    if ((await locator.count()) > 0) {
      await this.snapshot(this.originalSelector);
      this._resolvedLocator = locator;
      return locator;
    }

    return this.tryHeal();
  }

  // ── Action methods — each resolves the locator then delegates ──

  async click(options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.click(options);
  }

  async dblclick(options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.dblclick(options);
  }

  async fill(value: string, options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.fill(value, options);
  }

  async type(text: string, options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.type(text, options);
  }

  async press(key: string, options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.press(key, options);
  }

  async check(options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.check(options);
  }

  async uncheck(options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.uncheck(options);
  }

  async selectOption(values: any, options?: any): Promise<string[]> {
    const locator = await this.resolve(options);
    return locator.selectOption(values, options);
  }

  async hover(options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.hover(options);
  }

  async focus(options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.focus(options);
  }

  async scrollIntoViewIfNeeded(options?: any): Promise<void> {
    const locator = await this.resolve(options);
    return locator.scrollIntoViewIfNeeded(options);
  }

  async isVisible(): Promise<boolean> {
    const locator = await this.resolveForQuery();
    if (!locator) return false;
    return locator.isVisible();
  }

  async isHidden(): Promise<boolean> {
    const locator = await this.resolveForQuery();
    if (!locator) return true;
    return locator.isHidden();
  }

  async isEnabled(): Promise<boolean> {
    const locator = await this.resolve();
    return locator.isEnabled();
  }

  async isDisabled(): Promise<boolean> {
    const locator = await this.resolve();
    return locator.isDisabled();
  }

  async isChecked(): Promise<boolean> {
    const locator = await this.resolve();
    return locator.isChecked();
  }

  async textContent(): Promise<string | null> {
    const locator = await this.resolve();
    return locator.textContent();
  }

  async innerText(): Promise<string> {
    const locator = await this.resolve();
    return locator.innerText();
  }

  async innerHTML(): Promise<string> {
    const locator = await this.resolve();
    return locator.innerHTML();
  }

  async inputValue(): Promise<string> {
    const locator = await this.resolve();
    return locator.inputValue();
  }

  async getAttribute(name: string): Promise<string | null> {
    const locator = await this.resolve();
    return locator.getAttribute(name);
  }

  async boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> {
    const locator = await this.resolve();
    return locator.boundingBox();
  }

  async screenshot(options?: any): Promise<Buffer> {
    const locator = await this.resolve(options);
    return locator.screenshot(options);
  }

  async count(): Promise<number> {
    const locator = await this.resolveForQuery();
    if (!locator) return 0;
    return locator.count();
  }

  /**
   * Get the underlying resolved Playwright Locator.
   * Useful for assertions: expect(await healable.resolved()).toHaveText(...)
   */
  async resolved(): Promise<Locator> {
    return this.resolve();
  }

  /** Get the original selector for debugging. */
  getOriginalSelector(): string {
    return this.originalSelector;
  }
}
