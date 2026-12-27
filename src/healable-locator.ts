/**
 * HealableLocator — wraps a Playwright locator factory with healing.
 *
 * Locators are resolved on every action so Page Object Model instances can be
 * reused across navigations. Absence queries do not heal by default.
 */

import type { Frame, Locator, Page } from '@playwright/test';
import { HealingConfig } from './config';
import { HealingEngine } from './healing-engine';
import { HealingEvent, HealingResult, LocatorFactory } from './types';
import {
  describeAltText,
  describeLabel,
  describeLocator,
  describePlaceholder,
  describeRole,
  describeTestId,
  describeText,
  describeTitle,
  LocatorDescriptor,
} from './selector-utils';

export interface HealableLocatorHost {
  recordEvent(event: HealingEvent): void;
}

type HealScope = Page | Frame;

export class HealableLocator {
  private page: Page;
  private scope: HealScope;
  private descriptor: LocatorDescriptor;
  private engine: HealingEngine;
  private config: HealingConfig;
  private testFile: string;
  private testName: string;
  private host: HealableLocatorHost;

  constructor(
    page: Page,
    descriptor: LocatorDescriptor | string,
    engine: HealingEngine,
    config: HealingConfig,
    testFile: string,
    testName: string,
    host: HealableLocatorHost,
    scope?: HealScope
  ) {
    this.page = page;
    this.scope = scope ?? page;
    this.descriptor = typeof descriptor === 'string' ? describeLocator(descriptor) : descriptor;
    this.engine = engine;
    this.config = config;
    this.testFile = testFile;
    this.testName = testName;
    this.host = host;
  }

  private currentLocator(): Locator {
    return this.descriptor.create(this.scope);
  }

  private child(descriptor: LocatorDescriptor): HealableLocator {
    return new HealableLocator(
      this.page,
      {
        key: `${this.descriptor.key} >> ${descriptor.key}`,
        create: (scope) => descriptor.create(this.descriptor.create(scope)),
      },
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this.host,
      this.scope
    );
  }

  locator(selector: string): HealableLocator {
    return this.child(describeLocator(selector));
  }

  getByRole(
    role: Parameters<Page['getByRole']>[0],
    options?: Parameters<Page['getByRole']>[1]
  ): HealableLocator {
    return this.child(describeRole(role, options));
  }

  getByText(text: string | RegExp, options?: { exact?: boolean }): HealableLocator {
    return this.child(describeText(text, options));
  }

  getByLabel(label: string | RegExp, options?: { exact?: boolean }): HealableLocator {
    return this.child(describeLabel(label, options));
  }

  getByPlaceholder(placeholder: string | RegExp, options?: { exact?: boolean }): HealableLocator {
    return this.child(describePlaceholder(placeholder, options));
  }

  getByTestId(testId: string | RegExp): HealableLocator {
    return this.child(describeTestId(testId));
  }

  getByAltText(text: string | RegExp, options?: { exact?: boolean }): HealableLocator {
    return this.child(describeAltText(text, options));
  }

  getByTitle(text: string | RegExp, options?: { exact?: boolean }): HealableLocator {
    return this.child(describeTitle(text, options));
  }

  first(): HealableLocator {
    return this.refine((locator) => locator.first(), 'nth=0');
  }

  last(): HealableLocator {
    return this.refine((locator) => locator.last(), 'nth=-1');
  }

  nth(index: number): HealableLocator {
    return this.refine((locator) => locator.nth(index), `nth=${index}`);
  }

  filter(options: Parameters<Locator['filter']>[0]): HealableLocator {
    return this.refine((locator) => locator.filter(options), 'filter');
  }

  private refine(refineFn: (locator: Locator) => Locator, suffix: string): HealableLocator {
    return new HealableLocator(
      this.page,
      {
        key: `${this.descriptor.key} >> ${suffix}`,
        create: (scope) => refineFn(this.descriptor.create(scope)),
      },
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this.host,
      this.scope
    );
  }

  private actionTimeout(options?: { timeout?: number }): number {
    if (options && typeof options.timeout === 'number') {
      return options.timeout;
    }
    return this.config.timeout;
  }

  private isStrictModeViolation(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /strict mode violation/i.test(message);
  }

  private async waitForAttached(locator: Locator, timeout: number): Promise<boolean> {
    const count = await locator.count();
    if (count > 1) {
      throw new Error(
        `strict mode violation: ${this.descriptor.key} resolved to ${count} elements`
      );
    }
    if (timeout <= 0) {
      return count > 0;
    }
    try {
      await locator.waitFor({ state: 'attached', timeout });
      return true;
    } catch (error) {
      if (this.isStrictModeViolation(error)) {
        throw error;
      }
      return false;
    }
  }

  private async snapshot(locator: Locator, resolvedSelector: string): Promise<void> {
    await this.engine.captureFromLocator(
      locator.first(),
      this.descriptor.key,
      this.testFile,
      this.testName,
      resolvedSelector
    );
  }

  private async tryHeal(): Promise<Locator | null> {
    if (!this.config.enabled) {
      return null;
    }

    if (this.config.verbose) {
      console.log(`\n[Self-Healing] Locator failed: "${this.descriptor.key}". Attempting heal...`);
    }

    const result: HealingResult = await this.engine.attemptHeal(
      this.scope,
      this.descriptor.key,
      this.testFile,
      this.testName
    );

    this.host.recordEvent({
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
        `[Self-Healing] Locator "${this.descriptor.key}" needs manual review.\n${result.explanation}`
      );
    }

    if (this.config.verbose) {
      const status = result.needsReview ? 'Needs review' : 'Healed';
      console.log(`[Self-Healing] ${status}: "${this.descriptor.key}" → "${result.newSelector}"`);
      console.log(result.explanation);
    }

    const healedLocator = this.scope.locator(result.newSelector);
    await this.snapshot(healedLocator, result.newSelector);
    return healedLocator;
  }

  private async resolve(options?: { timeout?: number }): Promise<Locator> {
    const timeout = this.actionTimeout(options);
    const locator = this.currentLocator();
    const started = Date.now();
    const probeWait = Math.min(this.config.probeTimeout, timeout);

    if (await this.waitForAttached(locator, probeWait)) {
      await this.snapshot(locator, this.descriptor.key);
      return locator;
    }

    if (!this.config.fastHeal) {
      const remainingAfterProbe = Math.max(0, timeout - (Date.now() - started));
      const graceWait = Math.min(this.config.healGraceTimeout, remainingAfterProbe);
      if (graceWait > 0 && (await this.waitForAttached(locator, graceWait))) {
        await this.snapshot(locator, this.descriptor.key);
        return locator;
      }
    }

    const healed = await this.tryHeal();
    if (healed) {
      const remaining = Math.max(timeout - (Date.now() - started), this.config.probeTimeout);
      if (!(await this.waitForAttached(healed, remaining))) {
        throw new Error(
          `[Self-Healing] Healed locator "${this.descriptor.key}" was found but did not attach in time.`
        );
      }
      return healed;
    }

    const remaining = Math.max(0, timeout - (Date.now() - started));
    if (remaining > 0 && (await this.waitForAttached(locator, remaining))) {
      await this.snapshot(locator, this.descriptor.key);
      return locator;
    }

    if (!this.config.enabled) {
      throw new Error(
        `[Self-Healing] Locator "${this.descriptor.key}" not found and healing is disabled.`
      );
    }

    throw new Error(
      `[Self-Healing] Could not heal locator "${this.descriptor.key}".`
    );
  }

  private async resolveForQuery(): Promise<Locator | null> {
    const locator = this.currentLocator();
    const count = await locator.count();
    if (count > 1) {
      return locator;
    }
    if (count === 1) {
      await this.snapshot(locator, this.descriptor.key);
      return locator;
    }

    if (!this.config.healAbsenceQueries) {
      return null;
    }

    return this.tryHeal();
  }

  async click(options?: Parameters<Locator['click']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.click(options);
  }

  async dblclick(options?: Parameters<Locator['dblclick']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.dblclick(options);
  }

  async fill(value: string, options?: Parameters<Locator['fill']>[1]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.fill(value, options);
  }

  /** @deprecated Use pressSequentially() to match current Playwright APIs. */
  async type(text: string, options?: Parameters<Locator['pressSequentially']>[1]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.pressSequentially(text, options);
  }

  async pressSequentially(
    text: string,
    options?: Parameters<Locator['pressSequentially']>[1]
  ): Promise<void> {
    const locator = await this.resolve(options);
    return locator.pressSequentially(text, options);
  }

  async press(key: string, options?: Parameters<Locator['press']>[1]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.press(key, options);
  }

  async clear(options?: Parameters<Locator['clear']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.clear(options);
  }

  async check(options?: Parameters<Locator['check']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.check(options);
  }

  async uncheck(options?: Parameters<Locator['uncheck']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.uncheck(options);
  }

  async selectOption(
    values: Parameters<Locator['selectOption']>[0],
    options?: Parameters<Locator['selectOption']>[1]
  ): Promise<string[]> {
    const locator = await this.resolve(options);
    return locator.selectOption(values, options);
  }

  async setInputFiles(
    files: Parameters<Locator['setInputFiles']>[0],
    options?: Parameters<Locator['setInputFiles']>[1]
  ): Promise<void> {
    const locator = await this.resolve(options);
    return locator.setInputFiles(files, options);
  }

  async hover(options?: Parameters<Locator['hover']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.hover(options);
  }

  async focus(options?: Parameters<Locator['focus']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.focus(options);
  }

  async scrollIntoViewIfNeeded(options?: Parameters<Locator['scrollIntoViewIfNeeded']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.scrollIntoViewIfNeeded(options);
  }

  async waitFor(options?: Parameters<Locator['waitFor']>[0]): Promise<void> {
    const locator = await this.resolve(options);
    return locator.waitFor(options);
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

  async screenshot(options?: Parameters<Locator['screenshot']>[0]): Promise<Buffer> {
    const locator = await this.resolve(options);
    return locator.screenshot(options);
  }

  async count(): Promise<number> {
    const locator = await this.resolveForQuery();
    if (!locator) return 0;
    return locator.count();
  }

  async all(): Promise<Locator[]> {
    const locator = this.currentLocator();
    if ((await locator.count()) > 0) {
      return locator.all();
    }
    if (!this.config.healAbsenceQueries) {
      return [];
    }
    const healed = await this.tryHeal();
    return healed ? [healed] : [];
  }

  async resolved(): Promise<Locator> {
    return this.resolve();
  }

  /**
   * Synchronously returns the current underlying Playwright Locator without
   * triggering healing. Use this when passing to `expect()` so assertions run
   * on the raw locator and surface real failures instead of being healed away.
   *
   * Kept for backward compatibility. In page objects, prefer assertion
   * methods backed by plain Playwright locators, e.g. loginPage.expectWelcome().
   */
  asLocator(): Locator {
    return this.currentLocator();
  }

  getOriginalSelector(): string {
    return this.descriptor.key;
  }
}

export type { LocatorFactory };
