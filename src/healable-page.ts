/**
 * HealablePage — a proxy wrapper around Playwright's Page object.
 *
 * This is the primary API surface of the framework. Instead of using
 * `page.locator()` directly, page objects use `healablePage.locator()` which:
 *
 * 1. Tries the original selector
 * 2. On success → snapshots the element state for future healing
 * 3. On failure → invokes the healing engine to find a replacement
 *
 * IMPORTANT: This wrapper is transparent. All non-locator Page methods
 * are passed through unchanged. Assertions (expect) are NEVER healed.
 */

import type { Frame, Page } from '@playwright/test';
import { HealingConfig } from './config';
import { HealingEngine } from './healing-engine';
import { HealableLocator } from './healable-locator';
import { HealingEvent } from './types';
import {
  describeAltText,
  describeLabel,
  describeLocator,
  describePlaceholder,
  describeRole,
  describeTestId,
  describeText,
  describeTitle,
} from './selector-utils';

export { HealableLocator } from './healable-locator';

export class HealableFrame {
  constructor(
    private page: Page,
    private frameSelector: string,
    private engine: HealingEngine,
    private config: HealingConfig,
    private testFile: string,
    private testName: string,
    private host: HealablePage
  ) {}

  private async frame(): Promise<Frame> {
    const handle = await this.page.locator(this.frameSelector).elementHandle();
    const frame = await handle?.contentFrame();
    if (!frame) {
      throw new Error(`[Self-Healing] Frame "${this.frameSelector}" was not found.`);
    }
    return frame;
  }

  private async locatorFor(
    descriptor: ReturnType<typeof describeLocator>
  ): Promise<HealableLocator> {
    const frame = await this.frame();
    return new HealableLocator(
      this.page,
      descriptor,
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this.host,
      frame
    );
  }

  async locator(selector: string): Promise<HealableLocator> {
    return this.locatorFor(describeLocator(selector));
  }

  async getByRole(
    role: Parameters<Page['getByRole']>[0],
    options?: Parameters<Page['getByRole']>[1]
  ): Promise<HealableLocator> {
    return this.locatorFor(describeRole(role, options));
  }

  async getByText(text: string | RegExp, options?: { exact?: boolean }): Promise<HealableLocator> {
    return this.locatorFor(describeText(text, options));
  }

  async getByLabel(label: string | RegExp, options?: { exact?: boolean }): Promise<HealableLocator> {
    return this.locatorFor(describeLabel(label, options));
  }

  async getByPlaceholder(
    placeholder: string | RegExp,
    options?: { exact?: boolean }
  ): Promise<HealableLocator> {
    return this.locatorFor(describePlaceholder(placeholder, options));
  }

  async getByTestId(testId: string | RegExp): Promise<HealableLocator> {
    return this.locatorFor(describeTestId(testId));
  }
}

export class HealablePage {
  readonly page: Page;
  private engine: HealingEngine;
  private config: HealingConfig;
  private testFile: string;
  private testName: string;
  private events: HealingEvent[] = [];
  private ownedStoreClose: (() => void) | null = null;

  constructor(
    page: Page,
    engine: HealingEngine,
    config: HealingConfig,
    testFile: string,
    testName: string,
    ownedStoreClose?: () => void
  ) {
    this.page = page;
    this.engine = engine;
    this.config = config;
    this.testFile = testFile;
    this.testName = testName;
    this.ownedStoreClose = ownedStoreClose ?? null;
  }

  locator(selector: string): HealableLocator {
    return new HealableLocator(
      this.page,
      describeLocator(selector),
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  getByRole(role: Parameters<Page['getByRole']>[0], options?: Parameters<Page['getByRole']>[1]) {
    return new HealableLocator(
      this.page,
      describeRole(role, options),
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  getByText(text: string | RegExp, options?: { exact?: boolean }) {
    return new HealableLocator(
      this.page,
      describeText(text, options),
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  getByTestId(testId: string | RegExp) {
    return new HealableLocator(
      this.page,
      describeTestId(testId),
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  getByLabel(label: string | RegExp, options?: { exact?: boolean }) {
    return new HealableLocator(
      this.page,
      describeLabel(label, options),
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  getByPlaceholder(placeholder: string | RegExp, options?: { exact?: boolean }) {
    return new HealableLocator(
      this.page,
      describePlaceholder(placeholder, options),
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  getByAltText(text: string | RegExp, options?: { exact?: boolean }) {
    return new HealableLocator(
      this.page,
      describeAltText(text, options),
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  getByTitle(text: string | RegExp, options?: { exact?: boolean }) {
    return new HealableLocator(
      this.page,
      describeTitle(text, options),
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  frameLocator(selector: string): HealableFrame {
    return new HealableFrame(
      this.page,
      selector,
      this.engine,
      this.config,
      this.testFile,
      this.testName,
      this
    );
  }

  recordEvent(event: HealingEvent): void {
    this.events.push(event);
  }

  getEvents(): HealingEvent[] {
    return [...this.events];
  }

  /** Close a store owned by createHealablePage(). Fixture pages share a worker store. */
  dispose(): void {
    if (this.ownedStoreClose) {
      this.ownedStoreClose();
      this.ownedStoreClose = null;
    }
  }

  async goto(url: string, options?: Parameters<Page['goto']>[1]) {
    return this.page.goto(url, options);
  }

  async waitForLoadState(
    state?: Parameters<Page['waitForLoadState']>[0],
    options?: Parameters<Page['waitForLoadState']>[1]
  ) {
    return this.page.waitForLoadState(state, options);
  }

  async waitForURL(url: Parameters<Page['waitForURL']>[0], options?: Parameters<Page['waitForURL']>[1]) {
    return this.page.waitForURL(url, options);
  }

  async waitForTimeout(ms: number) {
    return this.page.waitForTimeout(ms);
  }

  async screenshot(options?: Parameters<Page['screenshot']>[0]) {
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

  async reload(options?: Parameters<Page['reload']>[0]) {
    return this.page.reload(options);
  }

  async goBack(options?: Parameters<Page['goBack']>[0]) {
    return this.page.goBack(options);
  }

  async goForward(options?: Parameters<Page['goForward']>[0]) {
    return this.page.goForward(options);
  }

  async evaluate<T, Arg>(
    fn: Parameters<Page['evaluate']>[0],
    arg?: Arg
  ): Promise<T> {
    return this.page.evaluate(fn as any, arg) as Promise<T>;
  }
}
