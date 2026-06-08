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
import { SnapshotStore } from './snapshot-store';
import { HealingEvent, HealingResult } from './types';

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
    // Build a Playwright role selector string
    let selector = `role=${role}`;
    if (options?.name) {
      const nameStr = options.name instanceof RegExp ? options.name.source : options.name;
      selector = `role=${role}[name="${nameStr}"]`;
    }
    return this.locator(selector);
  }

  getByText(text: string | RegExp, options?: { exact?: boolean }) {
    const textStr = text instanceof RegExp ? text.source : text;
    const selector = options?.exact ? `text="${textStr}"` : `text=${textStr}`;
    return this.locator(selector);
  }

  getByTestId(testId: string) {
    return this.locator(`[data-testid="${testId}"]`);
  }

  getByLabel(label: string | RegExp) {
    const labelStr = label instanceof RegExp ? label.source : label;
    return this.locator(`label=${labelStr}`);
  }

  getByPlaceholder(placeholder: string | RegExp) {
    const phStr = placeholder instanceof RegExp ? placeholder.source : placeholder;
    return this.locator(`[placeholder="${phStr}"]`);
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

  /**
   * Resolve the locator: try original, heal if needed.
   * Returns a working Playwright Locator.
   */
  private async resolve(): Promise<Locator> {
    if (this._resolvedLocator) return this._resolvedLocator;

    const locator = this.page.locator(this.originalSelector);

    try {
      // Try the original selector with a short timeout
      await locator.waitFor({ state: 'attached', timeout: 5000 });

      // Success! Capture snapshot for future healing
      await this.engine.captureSnapshot(
        this.page,
        this.originalSelector,
        this.testFile,
        this.testName
      );

      this._resolvedLocator = locator;
      return locator;
    } catch {
      // Original selector failed — attempt healing
      if (!this.config.enabled) {
        throw new Error(
          `[Self-Healing] Locator "${this.originalSelector}" not found and healing is disabled.`
        );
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

      // Record the event for the reporter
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

      if (!result.healed) {
        const msg = result.needsReview
          ? `[Self-Healing] Locator "${this.originalSelector}" needs manual review.\n${result.explanation}`
          : `[Self-Healing] Could not heal locator "${this.originalSelector}".\n${result.explanation}`;
        throw new Error(msg);
      }

      if (this.config.verbose) {
        console.log(`[Self-Healing] Healed: "${this.originalSelector}" → "${result.newSelector}"`);
        console.log(result.explanation);
      }

      // Use the healed selector
      const healedLocator = this.page.locator(result.newSelector!);
      await healedLocator.waitFor({ state: 'attached', timeout: 5000 });

      // Capture snapshot with the healed selector for next time
      await this.engine.captureSnapshot(
        this.page,
        result.newSelector!,
        this.testFile,
        this.testName
      );

      this._resolvedLocator = healedLocator;
      return healedLocator;
    }
  }

  // ── Action methods — each resolves the locator then delegates ──

  async click(options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.click(options);
  }

  async dblclick(options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.dblclick(options);
  }

  async fill(value: string, options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.fill(value, options);
  }

  async type(text: string, options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.type(text, options);
  }

  async press(key: string, options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.press(key, options);
  }

  async check(options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.check(options);
  }

  async uncheck(options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.uncheck(options);
  }

  async selectOption(values: any, options?: any): Promise<string[]> {
    const locator = await this.resolve();
    return locator.selectOption(values, options);
  }

  async hover(options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.hover(options);
  }

  async focus(): Promise<void> {
    const locator = await this.resolve();
    return locator.focus();
  }

  async scrollIntoViewIfNeeded(options?: any): Promise<void> {
    const locator = await this.resolve();
    return locator.scrollIntoViewIfNeeded(options);
  }

  async isVisible(): Promise<boolean> {
    const locator = await this.resolve();
    return locator.isVisible();
  }

  async isHidden(): Promise<boolean> {
    const locator = await this.resolve();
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
    const locator = await this.resolve();
    return locator.screenshot(options);
  }

  async count(): Promise<number> {
    const locator = await this.resolve();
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
