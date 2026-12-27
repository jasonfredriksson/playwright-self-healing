/**
 * BasePage — a reusable Page Object Model base class that wraps HealablePage.
 *
 * Extend this in your own page objects to get:
 *   - `this.healablePage` for self-healing interactive locators (actions)
 *   - `this.page` for the raw Playwright Page (assertions, navigation, waits)
 *
 * Example:
 *   export class LoginPage extends BasePage {
 *     get customerLogin() { return this.healablePage.getByRole('button', { name: 'Customer Login' }); }
 *     async clickCustomerLogin() {
 *       await this.customerLogin.click();
 *       await this.page.waitForURL('**\/customer');
 *     }
 *   }
 */

import type { Page } from '@playwright/test';
import { HealablePage } from './healable-page';

export class BasePage {
  readonly healablePage: HealablePage;
  readonly page: Page;

  constructor(healablePage: HealablePage) {
    this.healablePage = healablePage;
    this.page = healablePage.page;
  }
}
